import { PgBoss } from 'pg-boss'

import { PGBOSS_SCHEMA_NAME } from './connection.ts'
import type { BusDatabase } from './database.ts'
import { attachBusLogging } from './logging.ts'

/* До 1.4.4 Bun.SQL отдавал `uuid[]` строкой и не кодировал объект-параметр в JSON: `updateQueue` падал, а итог задачи с
   данными не записывался, и она уходила на повтор. */
const MIN_BUN_VERSION = '1.4.4'

/** Старый Bun в образе обязан уронить процесс на загрузке, чтобы выкатка встала на первом поде, а не терять итоги задач. */
export function assertBunVersion(version = Bun.version): void {
  if (Bun.semver.order(version, MIN_BUN_VERSION) < 0) {
    throw new Error(
      `шине задач нужен Bun ${MIN_BUN_VERSION} или новее, а работает ${version}: итоги задач не записались бы`,
    )
  }
}

/** Экземпляр pg-boss поверх базы шины, ещё не запущенный. Её соединений он не закрывает ни при остановке, ни при сорванном старте. */
export function createBus(options: {
  db: BusDatabase
  /** Надзор: срок исполнения, повторы, чистка. Ведёт его тот, кто берёт задачи. */
  supervise: boolean
  /** Порождать тики расписаний. */
  schedule: boolean
}): PgBoss {
  const boss = new PgBoss({
    db: options.db,
    schema: PGBOSS_SCHEMA_NAME,
    /* Схему ставит мигратор до выкатки: из пода индексы строились бы фоном на каждой реплике. На схеме старее своей pg-boss не
       стартует, и под не станет Ready. */
    migrate: false,
    supervise: options.supervise,
    schedule: options.schedule,
    /* По умолчанию раз в минуту: задача умершего пода висела бы active лишнюю минуту сверх своего срока. */
    monitorIntervalSeconds: 15,
    superviseIntervalSeconds: 15,
    registerInstance: false,
    /* Sentry регистрирует глобальный OpenTelemetry, и каждый опрос очереди стал бы спаном. */
    openTelemetry: { enabled: false },
  })
  attachBusLogging(boss)
  return boss
}

interface Startable {
  start: () => Promise<unknown>
  stop: (options: { graceful: boolean; close: boolean; timeout: number }) => Promise<void>
}

export interface BusHandle<T> {
  /** Запущенная шина. Первый вызов её поднимает, параллельные ждут тот же старт, после сбоя следующий начинает заново. После `stop` —
   *  прежняя, а если её не было — новая, и обе только для отправки. */
  get: () => Promise<T>
  /** Воркеры не берут новые задачи, активным дают закончить, остаток отказывается и уходит на повтор. */
  stop: (timeoutMs: number) => Promise<void>
  /** Поднялась хотя бы раз до остановки: разовый барьер готовности, а не «жива сейчас». */
  isStarted: () => boolean
  isStopping: () => boolean
}

/* Запас на отказ активным задачам после того, как терпение остановки вышло. */
const STOP_RESERVE_MS = 10_000

const AT_ONCE = { graceful: false, close: true, timeout: 1_000 }

/** Общий старт и остановка одной шины. `prepare` заводит очереди и расписания: без них шина не считается поднявшейся. `sendsOnly` —
 *  процесс уже выключается, и экземпляр нужен только для отправки. */
export function createBusHandle<T extends Startable>(
  create: (sendsOnly: boolean) => T,
  prepare: (boss: T, sendsOnly: boolean) => Promise<void>,
): BusHandle<T> {
  let current: { boss: T; ready: Promise<T> } | undefined
  let started = false
  let stopping = false

  async function start(boss: T): Promise<T> {
    try {
      await boss.start()
      await prepare(boss, stopping)
      /* Задачи pg-boss принимает и остановленный, а потребителя на него уже не поставить. */
      if (stopping) await boss.stop(AT_ONCE)
      else started = true
      return boss
    } catch (error) {
      /* Сначала сброс, потом уборка: параллельный `get` уже начинает новый экземпляр. Без уборки каждая неудачная попытка
         оставляла бы за собой таймеры. */
      if (current?.boss === boss) current = undefined
      await boss.stop(AT_ONCE).catch(() => undefined)
      throw error
    }
  }

  return {
    async get() {
      if (current === undefined) {
        const boss = create(stopping)
        current = { boss, ready: start(boss) }
      }
      return current.ready
    },
    async stop(timeoutMs) {
      stopping = true
      await current?.boss.stop({
        graceful: true,
        close: true,
        timeout: Math.max(1_000, timeoutMs - STOP_RESERVE_MS),
      })
    },
    isStarted: () => started,
    isStopping: () => stopping,
  }
}

const RETRY_BASE_MS = 5_000
const RETRY_MAX_MS = 60_000

/** Повторяет `start` с удвоением паузы, пока не выйдет (`true`) или процесс не начнёт выключаться (`false`): тогда его и не зовут. Не
 *  бросает. */
export async function startUntilReady(
  options: {
    start: () => Promise<unknown>
    isStopping: () => boolean
    onFailure: (error: unknown, attempt: number, retryInMs: number) => void
  },
  attempt = 1,
): Promise<boolean> {
  if (options.isStopping()) return false
  try {
    await options.start()
    return true
  } catch (error) {
    if (options.isStopping()) return false
    const retryInMs = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempt - 1))
    options.onFailure(error, attempt, retryInMs)
    await Bun.sleep(retryInMs)
    return startUntilReady(options, attempt + 1)
  }
}
