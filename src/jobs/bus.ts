import { PgBoss } from 'pg-boss'

import { PGBOSS_SCHEMA_NAME } from './connection.ts'
import type { BusDatabase } from './database.ts'
import { attachBusLogging } from './logging.ts'

/* Before 1.4.4 Bun.SQL returned `uuid[]` as a string and did not encode an object parameter to JSON: `updateQueue` failed, and the result
   of a job with data was not written, so the job went to a retry. */
const MIN_BUN_VERSION = '1.4.4'

/** An old Bun in the image must crash the process on load, so that the rollout stops at the first pod instead of losing job results. */
export function assertBunVersion(version = Bun.version): void {
  if (Bun.semver.order(version, MIN_BUN_VERSION) < 0) {
    throw new Error(
      `шине задач нужен Bun ${MIN_BUN_VERSION} или новее, а работает ${version}: итоги задач не записались бы`,
    )
  }
}

/** A pg-boss instance over the bus database, not yet started. It does not close the database connections,
 *  either on stop or on a failed start. */
export function createBus(options: {
  db: BusDatabase
  /** Supervision: execution deadline, retries, cleanup. Run by whoever takes the jobs. */
  supervise: boolean
  /** Generate schedule ticks. */
  schedule: boolean
}): PgBoss {
  const boss = new PgBoss({
    db: options.db,
    schema: PGBOSS_SCHEMA_NAME,
    /* The migrator installs the schema before the rollout: from a pod, indexes would be built in the background
       on every replica. On a schema older than its own, pg-boss does not start, and the pod will not
       become Ready. */
    migrate: false,
    supervise: options.supervise,
    schedule: options.schedule,
    /* The default is once a minute: a dead pod's job would stay active for an extra minute beyond its deadline. */
    monitorIntervalSeconds: 15,
    superviseIntervalSeconds: 15,
    registerInstance: false,
    /* Sentry registers a global OpenTelemetry, and every queue poll would become a span. */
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
  /** The started bus. The first call starts it, parallel calls wait for the same start, after a failure the next one starts over. After
   *  `stop` it is the previous one, or a new one if there was none, and both are for sending only. */
  get: () => Promise<T>
  /** Workers take no new jobs, active ones are allowed to finish, the rest are failed and go to a retry. */
  stop: (timeoutMs: number) => Promise<void>
  /** Has started at least once before the stop: a one-time readiness barrier, not "alive right now". */
  isStarted: () => boolean
  isStopping: () => boolean
}

/* Margin for failing the active jobs after the stop has run out of patience. */
const STOP_RESERVE_MS = 10_000

const AT_ONCE = { graceful: false, close: true, timeout: 1_000 }

/** Shared start and stop of one bus. `prepare` creates queues and schedules: without them the bus does not count as started. `sendsOnly`:
 *  the process is already shutting down, and the instance is needed only for sending. */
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
      /* A stopped pg-boss still accepts jobs, but a consumer can no longer be attached to it. */
      if (stopping) await boss.stop(AT_ONCE)
      else started = true
      return boss
    } catch (error) {
      /* Reset first, then clean up: a parallel `get` is already starting a new instance. Without the cleanup every failed attempt
         would leave timers behind. */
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

/** Retries `start`, doubling the pause, until it succeeds (`true`) or the process starts shutting down
 *  (`false`): then `start` is not even called. Does not throw. */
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
