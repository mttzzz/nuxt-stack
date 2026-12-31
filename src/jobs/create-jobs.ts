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
import {
  dropTicks,
  ensureSchedules,
  type ScheduleRegistry,
  type ScheduleTick,
  scheduleTickSchema,
} from './schedules.ts'
import { type JobHandler, registerWorker, type WorkOptions } from './worker.ts'

export interface JobsOptions<Q extends QueueRegistry, S extends ScheduleRegistry> {
  /** Application name: the `application_name` of the bus connections and the key of its rows in
   *  `pgboss.schedule`. If the name changes, the old rows stay in the database next to the new ones,
   *  and every tick fires twice. */
  name: string
  queues: Q
  schedules?: S
  /** Database URL, `POSTGRES_URL` by default. Read on the first access to the bus. */
  url?: () => string
  /** Whether this process takes jobs, if the mode allows it; yes by default. `false` is for a second deployment of the same
   *  image that only sends jobs: no consumers, no supervision, no schedules, and readiness does not wait for the bus. Its bus name
   *  is the same: the name decides who reads whose lost jobs. */
  consumes?: () => boolean
}

export interface Jobs<QueueName extends string, ScheduleName extends string> {
  /** The started bus. Without consumers (dev, test server) it starts lazily, on the first send. After `stop` it is
   * usable only for  sending. */
  get: () => Promise<PgBoss>
  /** Puts a job into the queue and wakes its worker in this process. `null`: the queue policy or `singletonKey` does not allow
   *  a second one like it. Also works after `stop`, right up to `close`. */
  send: (queue: QueueName, body: object, options?: SendOptions) => Promise<string | null>
  /** The queue has a job nobody has announced: call it once the transaction the job was sent in (`db`) has committed. Its consumers in this
   *  process look at once instead of at their next poll. Without consumers here it does nothing. */
  wake: (queue: QueueName) => void
  /** Attaches a consumer, retrying until it succeeds; `false`: the process started shutting down first. */
  work: <S extends ZodType>(
    queue: QueueName,
    schema: S,
    handler: JobHandler<output<S>>,
    options?: WorkOptions,
  ) => Promise<boolean>
  /** Starts the tick consumers. Every schedule requires a handler: without it there is no one to take its ticks. */
  workSchedules: (handlers: Readonly<Record<ScheduleName, JobHandler<ScheduleTick>>>) => Promise<boolean>
  /** Nitro plugin: where the process takes jobs, starts the bus in the background, sets up the lost-job consumer and calls
   *  `register`, where you set up your own consumers. */
  plugin: (register: () => void) => NitroAppPlugin
  /** First shutdown phase, intake: workers, supervision and schedules take nothing new, active jobs finish, those that don't
   *  make it go to retry. Sending keeps working: jobs are sent both by these handlers and by the requests that shutdown waits for.
   *  Fits within `timeoutMs` even if the database doesn't respond; it can't take less than two seconds. A repeated call gets the
   *  same stop. */
  stop: (timeoutMs: number) => Promise<void>
  /** Second phase: new sends are refused, started ones reach the database, connections are closed. The deadline is as for `stop`.
   *  Without a prior `stop` it does that first too, so one call is enough for a script. Call it before closing the application's
   *  pool: sending within the application's transaction goes through that pool. A repeated call gets the same close. */
  close: (timeoutMs: number) => Promise<void>
  /** Readiness barrier: whether the bus has started at least once. `off`: where it is lazy, and in dev, where its schema may not exist. */
  startupBarrier: () => boolean | 'off'
}

/* How long a shutdown phase actually waits. pg-boss waits for its own queries without a deadline when stopping, and on a dead network
   the phase would take up the whole pod grace period. It can't take less than two seconds: pg-boss always gives one to active jobs. */
const limitOf = (timeoutMs: number): number => Math.max(2_000, timeoutMs - 1_000)

/* By then the pod of the previous release is gone, and with it the last ticks of what the registry has dropped. */
const LEFTOVER_MS = 60_000

function defaultUrl(): string {
  const url = process.env.POSTGRES_URL
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  return url
}

/** Application job bus: one pg-boss instance and one pool of its own per process. The environment sets the mode (`modes.ts`). */
export function createJobs<const Q extends QueueRegistry, const S extends ScheduleRegistry>(
  options: JobsOptions<Q, S>,
): Jobs<keyof Q & string, keyof S & string> {
  return createJobsWithDeadline(options)
}

/** The same with its own query deadline: for the package's tests, not exposed outside. */
export function createJobsWithDeadline<const Q extends QueueRegistry, const S extends ScheduleRegistry>(
  options: JobsOptions<Q, S>,
  statementDeadlineMs?: number,
  leftoverMs = LEFTOVER_MS,
): Jobs<keyof Q & string, keyof S & string> {
  const { name, queues, url = defaultUrl, consumes = () => true } = options
  const schedules: ScheduleRegistry = options.schedules ?? {}
  if (!OBJECT_NAME.test(name)) throw new Error(`имя шины «${name}»: допустимы латинские буквы, цифры и _ - . /`)

  const lostQueue = `${name}.lost`
  const takesJobs = (): boolean => consumes() && shouldRegisterWorker()
  const runsSchedules = (): boolean => consumes() && shouldRunSchedules()

  /* Each start attempt is a new pg-boss instance, and it doesn't close connections behind it: all attempts share them. */
  const database = openBusDatabase(() => openBusPool(url(), name), statementDeadlineMs)

  /* The last tick of a dropped schedule has no consumer any more: it would lie in its queue for as long as the queue keeps jobs, and look like
     one that is stuck. */
  let leftovers: ReturnType<typeof setTimeout> | undefined
  function dropLeftovers(boss: PgBoss, removed: readonly string[]): void {
    const orphaned = removed.filter((queue) => queues[queue] === undefined)
    if (orphaned.length === 0) return
    leftovers = setTimeout(() => {
      void dropTicks(boss, orphaned).then(
        (count) => logger.info('тики снятых расписаний удалены', { queues: orphaned, count }),
        (error: unknown) => logger.warn('тики снятых расписаний не удалены', { queues: orphaned, error }),
      )
    }, leftoverMs)
    leftovers.unref()
  }

  const bus = createBusHandle(
    (sendsOnly) =>
      createBus({ db: database, supervise: !sendsOnly && takesJobs(), schedule: !sendsOnly && runsSchedules() }),
    async (boss, sendsOnly) => {
      /* Queue settings are managed by whoever takes jobs. A process that only sends may, during a rollout, be the previous release,
         and even run after the new one: if it reconciled the queues with its own registry, it would restore their old settings. */
      const own = (registry: QueueRegistry) => (sendsOnly || !consumes() ? missingQueues(boss, registry) : registry)
      /* The lost-job queue goes first: the others reference it. */
      await ensureQueues(boss, await own({ [lostQueue]: LOST_QUEUE }))
      await ensureQueues(boss, await own(queues), lostQueue)
      /* A schedule references a queue, hence after the queues, and only where schedules are managed. */
      if (!sendsOnly && runsSchedules()) {
        const { doubled, ...changes } = await ensureSchedules(boss, schedules, name)
        logger.info('расписания сведены с реестром', changes)
        dropLeftovers(boss, changes.removed)
        if (doubled.length > 0) logger.warn('у расписаний есть строки под чужим ключом: тики пойдут дважды', doubled)
      }
    },
  )

  /* One start loop per process: every consumer waits for it too, so a failure is logged once, not once per queue. */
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

  /* Shutdown has two phases because work that sends jobs ends later than intake: it is finished after the signal. */
  let stopped = false
  async function stopInTime(timeoutMs: number): Promise<void> {
    const limitMs = limitOf(timeoutMs)
    clearTimeout(leftovers)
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
      /* A send already started may have more than one query ahead of it: the bus may have only just been started for it. */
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

  /* Workers of this process: queue — ids. */
  const workers = new Map<string, readonly string[]>()
  async function attach(queue: string, register: (boss: PgBoss) => Promise<readonly string[]>): Promise<boolean> {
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
    /* Only this consumer reports failed jobs: everyone who takes jobs has it. */
    reporting ??= attach(lostQueue, async (boss) => [await registerLostWorker(boss, lostQueue, schedules)])
    return attach(queue, (boss) => registerWorker(boss, queue, spec, schema, handler, workOptions))
  }

  function rouse(boss: PgBoss, queue: string): void {
    for (const worker of workers.get(queue) ?? []) boss.notifyWorker(worker)
  }

  async function enqueue(queue: string, body: object, sendOptions: SendOptions): Promise<string | null> {
    const boss = await get()
    const id = await boss.send(queue, body, sendOptions)
    /* A person is waiting at the screen for a login code, and the next poll is seconds away. The worker will not yet see
       a delayed job or a job in an uncommitted transaction. */
    if (!sendOptions.db && !sendOptions.startAfter) rouse(boss, queue)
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
    wake(queue) {
      if (!workers.has(queue)) return
      /* A bus that is closed has nobody to wake. */
      void get().then(
        (boss) => rouse(boss, queue),
        () => undefined,
      )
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
      /* The dev server restarts the application: the new instance must not find the old bus still alive. */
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
