import { rootCauseMessage } from '../../postgres/root-cause.ts'
import { createTransientGate, isTransientPgError } from '../../postgres/transient.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { isDatabaseFailure } from './database-failure.ts'

/* FAILED TO READ THE SESSION. While the database is down this happens on every request, and the logger's warn and error are Sentry events:
   hence one line per minute, with the number of skipped ones. A break that passes by itself (a planned rollout of the pooler) is not
   an event for its first minute. */

const INTERVAL_MS = 60_000
const MAX_CAUSE_CHARS = 200

export interface ReadFailure {
  /** Request path without the query: it can carry signatures and tokens. `readSession` has none. */
  path: string | undefined
  cause: unknown
  /** How many failures passed silently since the previous report. */
  suppressed: number
  /** The cause is the database, not a bug in the reading code. */
  database: boolean
  /** A break of the connection that is younger than a minute: it usually passes by itself. */
  isPassing: boolean
}

const logger = createLogger('session')

function logFailure({ path, cause, suppressed, database, isPassing }: ReadFailure): void {
  if (database) {
    const error = rootCauseMessage(cause).slice(0, MAX_CAUSE_CHARS)
    const fields = { path, suppressed, error }
    if (isPassing) logger.info('сессию не прочитать: связь с базой оборвалась, защищённые ручки отдают 503', fields)
    else logger.warn('сессию не прочитать: база не отвечает, защищённые ручки отдают 503', fields)
  } else {
    logger.error('чтение сессии падает, защищённые ручки отдают 503', cause, { path, suppressed })
  }
}

export type ReportFailure = (cause: unknown, path: string | undefined) => void

/** Report of a read failure, at most once a minute. */
export function createFailureReporter(report = logFailure): ReportFailure {
  let reportedAt = Number.NEGATIVE_INFINITY
  let suppressed = 0
  const isYoung = createTransientGate()
  return (cause, path) => {
    const now = Date.now()
    const isPassing = isTransientPgError(cause) && isYoung()
    if (now - reportedAt < INTERVAL_MS) {
      suppressed += 1
      return
    }
    report({ path, cause, suppressed, database: isDatabaseFailure(cause), isPassing })
    reportedAt = now
    suppressed = 0
  }
}
