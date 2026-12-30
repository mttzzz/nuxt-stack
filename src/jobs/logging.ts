import { withScope } from '@sentry/bun'

import { messageOf } from '../postgres/refused-value.ts'
import { isLockTimeout } from '../postgres/sql-state.ts'
import { createTransientGate, isTransientPgError } from '../postgres/transient.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
/* From its own file, not from `/logger`: project unit tests replace that module with `createLogger` alone. */
import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'

/* An `error` record is an issue in Sentry, and when the database goes down pg-boss emits the same error on every polling and
   supervision pass, dozens of times a minute. So identical text is logged once per window, and a dropped connection is logged
   as an info line for the first minute: a planned switchover of the pooler or the master resolves by itself. */

export const logger = createLogger('jobs')

/** An `error` record about a failed job — with a separate issue for each queue. The logger itself tells events apart by
 *  call site, and that is the same for all queues: while the first queue's issue is open, nobody would learn of a second
 *  broken queue. The fingerprint has no id or reason: with them an issue would be created for every job. */
export function reportFailedJob(
  queue: string,
  kind: 'failed' | 'final' | 'invalid' | 'lost',
  message: string,
  fields: Readonly<Record<string, unknown>>,
): void {
  withScope((scope) => {
    scope.setFingerprint(['jobs', queue, kind])
    logger.error(`${queue}: ${message}`, fields)
  })
}

/* The error text comes from the driver and can be long. */
const TEXT_MAX_CHARS = 500

/* pg-boss sends a worker failure as a plain object, not an Error. This code is on the error handling path,
   so it does not throw itself. */
function textOf(value: unknown): string {
  try {
    return typeof value === 'object' && value !== null && 'message' in value ? messageOf(value) : String(value)
  } catch {
    return Object.prototype.toString.call(value)
  }
}

/* A planned switchover can leave the database without a replica for minutes: commits hang, and whoever starts meanwhile runs into the lock
   limit of pg-boss. Elsewhere a lock timeout is a finding, so only the start is patient with it. */
const START_QUIET_MS = 2 * 60_000

/** Report of failed attempts of one start, of the bus or of a queue consumer. The silence is counted from the first passing failure, whatever
 *  the gap to the next: an attempt waits for a lock up to a minute, and a gate that opens anew after a quiet minute would never speak. */
export function createStartFailureReporter(what: string): (error: unknown, attempt: number, retryInMs: number) => void {
  let failingSince: number | undefined
  /* A broken start (foreign schema, wrong password) does not fix itself: we remind about it at most once every ten minutes. */
  const throttle = createLogThrottle(10 * 60_000)
  return (error, attempt, retryInMs) => {
    const text = textOf(error)
    const fields = { attempt, retryInMs, error: text.slice(0, TEXT_MAX_CHARS) }
    const isPassing = isTransientPgError(error) || isLockTimeout(error)
    if (isPassing) failingSince ??= Date.now()
    if (isPassing && Date.now() - failingSince! < START_QUIET_MS) logger.info(`${what}, повтор`, fields)
    else if (throttle(text) !== undefined) logger.error(`${what}, повтор`, fields)
  }
}

export interface BusEvents {
  on: {
    (event: 'error', listener: (error: unknown) => void): unknown
    (event: 'warning', listener: (warning: { message: string; data?: object }) => void): unknown
  }
}

/** Attaches bus event listeners. `error` is mandatory: PgBoss is an EventEmitter, an event without a listener crashes the process. */
export function attachBusLogging(boss: BusEvents): void {
  const isQuiet = createTransientGate()
  const throttle = createLogThrottle(5 * 60_000)
  boss.on('error', (error) => {
    const text = textOf(error)
    const quiet = isTransientPgError(error) && isQuiet()
    /* The quiet line has its own key: otherwise it would take the slot of the `error` record that is due at the 60th second. */
    const suppressed = throttle(`${quiet ? 'quiet' : 'error'}:${text}`)
    if (suppressed === undefined) return
    const fields = { error: text.slice(0, TEXT_MAX_CHARS), suppressed }
    if (quiet) logger.info('pg-boss: временная ошибка соединения', fields)
    else logger.error('pg-boss: ошибка', fields)
  })
  /* Not a failure but a pg-boss observation: a long queue, a slow query, clock drift. */
  boss.on('warning', ({ message, data }) => {
    const suppressed = throttle(`warning:${message}`)
    if (suppressed !== undefined) logger.info('pg-boss: предупреждение', { warning: message, data, suppressed })
  })
}
