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
import { ensureQueues, missingQueues, OBJECT_NAME, type QueueRegistry } from './queues.ts'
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
  /** Запущенная шина. Без потребителей (dev, сервер тестов) поднимается лениво, на первой отправке. После `stop` годится только для
   *  отправки. */
  get: () => Promise<PgBoss>
  /** Кладёт задачу в очередь и будит её воркер в этом процессе. `null` — вторую такую не пускает политика очереди или
   *  `singletonKey`. Работает и после `stop`, до самого `close`. */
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
  /** Первая фаза выключения — приём: воркеры, надзор и расписания не берут нового, активные задачи доигрывают, не успевшие уходят
   *  на повтор. Отправка работает дальше: задачи ставят и эти обработчики, и запросы, которых ждёт выключение. Укладывается в
   *  `timeoutMs`, даже если база не отвечает; меньше двух секунд не выходит. Повторный вызов получает ту же остановку. */
  stop: (timeoutMs: number) => Promise<void>
  /** Вторая фаза: новым отправкам отказ, начатые доходят до базы, соединения закрываются. Срок — как у `stop`. Без `stop` сначала
   *  делает и его, поэтому скрипту хватит одного вызова. Звать раньше закрытия пула приложения: через него идёт отправка в его
   *  транзакции. Повторный вызов получает то же закрытие. */
  close: (timeoutMs: number) => Promise<void>
  /** Барьер готовности: поднялась ли шина хотя бы раз. `off` — где она ленивая, и в dev, где её схемы может не быть. */
  startupBarrier: () => boolean | 'off'
}

/* Сколько на деле ждёт фаза выключения. Своих запросов pg-boss при остановке ждёт без срока, и на мёртвой сети она заняла бы весь
   грейс пода. Меньше двух секунд не выходит: одну он всегда отдаёт активным задачам. */
const limitOf = (timeoutMs: number): number => Math.max(2_000, timeoutMs - 1_000)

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
    (sendsOnly) =>
      createBus({ db: database, supervise: !sendsOnly && takesJobs(), schedule: !sendsOnly && runsSchedules() }),
    async (boss, sendsOnly) => {
      /* Настройки очередей ведёт тот, кто берёт задачи. Процесс, который только отправляет, на выкатке бывает и прошлым релизом,
         причём после нового: сведи он очереди к своему реестру — вернул бы им прежние настройки. */
      const own = (registry: QueueRegistry) => (sendsOnly || !consumes() ? missingQueues(boss, registry) : registry)
      /* Очередь потерянных — первой: остальные на неё ссылаются. */
      await ensureQueues(boss, await own({ [lostQueue]: LOST_QUEUE }))
      await ensureQueues(boss, await own(queues), lostQueue)
      /* Расписание ссылается на очередь, поэтому после них, и только там, где расписания ведутся. */
      if (!sendsOnly && runsSchedules()) {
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

  /* Выключение идёт в две фазы, потому что работа, которая ставит задачи, кончается позже приёма: её доигрывают после сигнала. */
  let stopped = false
  async function stopInTime(timeoutMs: number): Promise<void> {
    const limitMs = limitOf(timeoutMs)
    try {
      if ((await withDeadline(bus.stop(timeoutMs), limitMs)) === EXPIRED) {
        logger.info('шина не остановилась в срок: незаписанные итоги задач снимет надзор', { limitMs })
      }
    } finally {
      stopped = true
    }
  }
  let stopping: Promise<void> | undefined
  const stop = (timeoutMs: number): Promise<void> => (stopping ??= stopInTime(timeoutMs))

  let closed = false
  const sending = new Set<Promise<unknown>>()
  async function closeAfterSending(timeoutMs: number): Promise<void> {
    try {
      if (!stopped) await stop(timeoutMs - 1_000)
    } finally {
      closed = true
      /* Начатой отправке впереди бывает не один запрос: шину под неё могли только что поднять. */
      await Promise.allSettled(sending)
      await database.close(5)
    }
  }
  async function closeInTime(timeoutMs: number): Promise<void> {
    const limitMs = limitOf(timeoutMs)
    if ((await withDeadline(closeAfterSending(timeoutMs), limitMs)) !== EXPIRED) return
    closed = true
    logger.info('шина не закрылась в срок, соединения оборваны', { limitMs, sending: sending.size })
    await database.close(0)
  }
  let closing: Promise<void> | undefined
  const close = (timeoutMs: number): Promise<void> => (closing ??= closeInTime(timeoutMs))

  async function get(): Promise<PgBoss> {
    if (closed) throw new Error('шина задач закрыта и задач больше не принимает')
    return bus.get()
  }

  /* Воркеры этого процесса: очередь — id. */
  const workers = new Map<string, string>()
  async function attach(queue: string, register: (boss: PgBoss) => Promise<string>): Promise<boolean> {
    await whenStarted()
    const registered = await startUntilReady({
      start: async () => {
        workers.set(queue, await register(await bus.get()))
      },
      isStopping: bus.isStopping,
      onFailure: createStartFailureReporter(`${queue}: потребитель не поставлен`),
    })
    if (registered) logger.info(`${queue}: потребитель поставлен`)
    return registered
  }

  let reporting: Promise<boolean> | undefined
  const work: Jobs<string, string>['work'] = async (queue, schema, handler, workOptions = {}) => {
    const spec = queues[queue]
    if (spec === undefined) throw new Error(`очереди ${queue} нет в реестре`)
    /* О проваленных задачах сообщает только этот потребитель: он есть у каждого, кто берёт задачи. */
    reporting ??= attach(lostQueue, (boss) => registerLostWorker(boss, lostQueue, schedules))
    return attach(queue, (boss) => registerWorker(boss, queue, spec, schema, handler, workOptions))
  }

  async function enqueue(queue: string, body: object, sendOptions: SendOptions): Promise<string | null> {
    const boss = await get()
    const id = await boss.send(queue, body, sendOptions)
    /* Человек ждёт код входа у экрана, а до следующего опроса — секунды. Отложенную задачу и задачу в незакрытой транзакции
       воркер ещё не увидит. */
    const worker = workers.get(queue)
    if (worker !== undefined && !sendOptions.db && !sendOptions.startAfter) boss.notifyWorker(worker)
    return id
  }

  return {
    get,
    send: async (queue, body, sendOptions = {}) => {
      const sent = enqueue(queue, body, sendOptions)
      sending.add(sent)
      try {
        return await sent
      } finally {
        sending.delete(sent)
      }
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
        void close(2_000).catch(() => undefined)
      })
      if (!takesJobs()) return
      void whenStarted()
      register()
    },
    stop,
    close,
    startupBarrier: () => (import.meta.dev || !takesJobs() ? 'off' : bus.isStarted()),
  }
}
