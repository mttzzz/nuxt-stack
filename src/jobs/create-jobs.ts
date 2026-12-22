import type { NitroAppPlugin } from 'nitro/types'
import type { PgBoss, SendOptions } from 'pg-boss'
import type { output, ZodType } from 'zod'

import { EXPIRED, withDeadline } from '../server/deadline.ts'
import { assertBunVersion, createBus, createBusHandle, startUntilReady } from './bus.ts'
import { openBusPool } from './connection.ts'
import { openBusDatabase } from './database.ts'
import { createStartFailureReporter, logger } from './logging.ts'
import { LOST_QUEUE, registerLostWorker } from './lost.ts'
import { shouldRegisterWorker, shouldRunSchedules } from './modes.ts'
import { ensureQueues, OBJECT_NAME, type QueueRegistry } from './queues.ts'
import { ensureSchedules, type ScheduleRegistry, type ScheduleTick, scheduleTickSchema } from './schedules.ts'
import { type JobHandler, registerWorker, type WorkOptions } from './worker.ts'

export interface JobsOptions<Q extends QueueRegistry, S extends ScheduleRegistry> {
  /** Имя приложения: `application_name` соединений шины и ключ его строк в `pgboss.schedule`. Со сменой имени прежние строки
   *  останутся в базе рядом с новыми, и каждый тик пойдёт дважды. */
  name: string
  queues: Q
  schedules?: S
  /** Адрес базы, по умолчанию `POSTGRES_URL`. Читается при первом обращении к шине. */
  url?: () => string
  /** Берёт ли задачи этот процесс, если режим это разрешает; по умолчанию — да. `false` — у второго развёртывания того же
   *  образа, которое задачи только отправляет: ни потребителей, ни надзора, ни расписаний, и готовность шину не ждёт. Имя шины
   *  у него то же: оно решает, чьи потерянные задачи кто прочтёт. */
  consumes?: () => boolean
}

export interface Jobs<QueueName extends string, ScheduleName extends string> {
  /** Запущенная шина. Без потребителей (dev, сервер тестов) поднимается лениво, на первой отправке. */
  get: () => Promise<PgBoss>
  /** Кладёт задачу в очередь и будит её воркер в этом процессе. `null` — вторую такую не пускает политика очереди или
   *  `singletonKey`. */
  send: (queue: QueueName, body: object, options?: SendOptions) => Promise<string | null>
  /** Ставит потребителя, повторяя, пока не выйдет; `false` — процесс начал выключаться раньше. */
  work: <S extends ZodType>(
    queue: QueueName,
    schema: S,
    handler: JobHandler<output<S>>,
    options?: WorkOptions,
  ) => Promise<boolean>
  /** Ставит потребителей тиков. Обработчик обязателен каждому расписанию: тики без него некому забрать. */
  workSchedules: (handlers: Readonly<Record<ScheduleName, JobHandler<ScheduleTick>>>) => Promise<boolean>
  /** Плагин Nitro: там, где процесс берёт задачи, поднимает шину в фоне, ставит потребителя потерянных задач и зовёт `register` —
   *  в нём ставят своих. */
  plugin: (register: () => void) => NitroAppPlugin
  /** Останавливает шину, затем закрывает её пул — не позже чем за `timeoutMs`, даже если база не отвечает; меньше двух секунд
   *  не выходит. Звать раньше закрытия пула приложения: активные задачи ещё ходят в базу. Остановка одна на процесс, повторный
   *  вызов получает её же. */
  stop: (timeoutMs: number) => Promise<void>
  /** Барьер готовности: поднялась ли шина хотя бы раз. `off` — где она ленивая, и в dev, где её схемы может не быть. */
  startupBarrier: () => boolean | 'off'
}

function defaultUrl(): string {
  const url = process.env.POSTGRES_URL
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  return url
}

/** Шина задач приложения: один экземпляр pg-boss и один его пул на процесс. Режим задаёт окружение (`modes.ts`). */
export function createJobs<const Q extends QueueRegistry, const S extends ScheduleRegistry>(
  options: JobsOptions<Q, S>,
): Jobs<keyof Q & string, keyof S & string> {
  return createJobsWithDeadline(options)
}

/** Она же со своим сроком запроса: для тестов пакета, наружу не отдаётся. */
export function createJobsWithDeadline<const Q extends QueueRegistry, const S extends ScheduleRegistry>(
  options: JobsOptions<Q, S>,
  statementDeadlineMs?: number,
): Jobs<keyof Q & string, keyof S & string> {
  const { name, queues, url = defaultUrl, consumes = () => true } = options
  const schedules: ScheduleRegistry = options.schedules ?? {}
  if (!OBJECT_NAME.test(name)) throw new Error(`имя шины «${name}»: допустимы латинские буквы, цифры и _ - . /`)

  const lostQueue = `${name}.lost`
  const takesJobs = (): boolean => consumes() && shouldRegisterWorker()
  const runsSchedules = (): boolean => consumes() && shouldRunSchedules()

  /* Каждая попытка старта — новый экземпляр pg-boss, а соединений он за собой не закрывает: у всех попыток они общие. */
  const database = openBusDatabase(() => openBusPool(url(), name), statementDeadlineMs)

  const bus = createBusHandle(
    () => createBus({ db: database, supervise: takesJobs(), schedule: runsSchedules() }),
    async (boss) => {
      /* Очередь потерянных — первой: остальные на неё ссылаются. */
      await ensureQueues(boss, { [lostQueue]: LOST_QUEUE })
      await ensureQueues(boss, queues, lostQueue)
      /* Расписание ссылается на очередь, поэтому после них, и только там, где расписания ведутся. */
      if (runsSchedules()) {
        const { doubled, ...changes } = await ensureSchedules(boss, schedules, name)
        logger.info('расписания сведены с реестром', changes)
        if (doubled.length > 0) logger.warn('у расписаний есть строки под чужим ключом: тики пойдут дважды', doubled)
      }
    },
  )

  /* Цикл старта один на процесс: его ждёт и каждый потребитель, поэтому о сбое одна запись, а не по одной на очередь. */
  let starting: Promise<void> | undefined
  async function startInBackground(): Promise<void> {
    const started = await startUntilReady({
      start: bus.get,
      isStopping: bus.isStopping,
      onFailure: createStartFailureReporter('шина задач не стартовала'),
    })
    if (started) logger.info('шина задач запущена')
  }
  const whenStarted = (): Promise<void> => (starting ??= startInBackground())

  let stopping: Promise<void> | undefined
  async function stopBusThenDatabase(timeoutMs: number): Promise<void> {
    try {
      await bus.stop(timeoutMs)
    } finally {
      await database.close(5)
    }
  }
  async function stopInTime(timeoutMs: number): Promise<void> {
    /* Своих запросов pg-boss при остановке ждёт без срока, и на мёртвой сети она заняла бы весь грейс пода. Меньше двух секунд не
       выходит: одну он всегда отдаёт активным задачам. */
    const limitMs = Math.max(2_000, timeoutMs - 1_000)
    if ((await withDeadline(stopBusThenDatabase(timeoutMs), limitMs)) !== EXPIRED) return
    logger.info('шина не остановилась в срок, соединения оборваны: незаписанные итоги задач снимет надзор', { limitMs })
    await database.close(0)
  }
  const stop = (timeoutMs: number): Promise<void> => (stopping ??= stopInTime(timeoutMs))

  /* Воркеры этого процесса: очередь — id. */
  const workers = new Map<string, string>()
  async function attach(queue: string, register: (boss: PgBoss) => Promise<string>): Promise<boolean> {
    const registered = await startUntilReady({
      start: async () => {
        await whenStarted()
        workers.set(queue, await register(await bus.get()))
      },
      isStopping: bus.isStopping,
      onFailure: createStartFailureReporter(`${queue}: потребитель не поставлен`),
    })
    if (registered) logger.info(`${queue}: потребитель поставлен`)
    return registered
  }

  const work: Jobs<string, string>['work'] = async (queue, schema, handler, workOptions = {}) => {
    const spec = queues[queue]
    if (spec === undefined) throw new Error(`очереди ${queue} нет в реестре`)
    return attach(queue, (boss) => registerWorker(boss, queue, spec, schema, handler, workOptions))
  }

  return {
    get: bus.get,
    send: async (queue, body, sendOptions = {}) => {
      const boss = await bus.get()
      const id = await boss.send(queue, body, sendOptions)
      /* Человек ждёт код входа у экрана, а до следующего опроса — секунды. Отложенную задачу и задачу в незакрытой транзакции
         воркер ещё не увидит. */
      const worker = workers.get(queue)
      if (worker !== undefined && !sendOptions.db && !sendOptions.startAfter) boss.notifyWorker(worker)
      return id
    },
    work,
    workSchedules: async (handlers) => {
      const registered = await Promise.all(
        Object.entries<JobHandler<ScheduleTick>>(handlers).map(([queue, handler]) =>
          work(queue, scheduleTickSchema, handler),
        ),
      )
      return registered.every(Boolean)
    },
    plugin: (register) => (nitroApp) => {
      assertBunVersion()
      /* Dev-сервер перезапускает приложение: новый экземпляр не должен застать старую шину живой. */
      nitroApp.hooks.hook('close', () => {
        void stop(2_000).catch(() => undefined)
      })
      if (!takesJobs()) return
      void whenStarted()
      void attach(lostQueue, (boss) => registerLostWorker(boss, lostQueue, schedules))
      register()
    },
    stop,
    startupBarrier: () => (import.meta.dev || !takesJobs() ? 'off' : bus.isStarted()),
  }
}
