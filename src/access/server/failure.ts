import { rootCauseMessage } from '../../postgres/root-cause.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { isDatabaseFailure } from './database-failure.ts'

/* FAILED TO READ THE SESSION. While the database is down this happens on every request, and the logger's warn and error are Sentry events:
   hence one line per minute, with the number of skipped ones. */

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
}

const logger = createLogger('session')

function logFailure({ path, cause, suppressed, database }: ReadFailure): void {
  if (database) {
    const error = rootCauseMessage(cause).slice(0, MAX_CAUSE_CHARS)
    logger.warn('сессию не прочитать: база не отвечает, защищённые ручки отдают 503', { path, suppressed, error })
  } else {
    logger.error('чтение сессии падает, защищённые ручки отдают 503', cause, { path, suppressed })
  }
}

export type ReportFailure = (cause: unknown, path: string | undefined) => void

/** Report of a read failure, at most once a minute. */
export function createFailureReporter(report = logFailure): ReportFailure {
  let reportedAt = Number.NEGATIVE_INFINITY
  let suppressed = 0
  return (cause, path) => {
    const now = Date.now()
    if (now - reportedAt < INTERVAL_MS) {
      suppressed += 1
      return
    }
    report({ path, cause, suppressed, database: isDatabaseFailure(cause) })
    reportedAt = now
    suppressed = 0
  }
}
