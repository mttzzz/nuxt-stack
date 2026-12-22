import { rootCauseMessage } from '../../postgres/root-cause.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { isDatabaseFailure } from './database-failure.ts'

/* СЕССИЮ НЕ УДАЛОСЬ ПРОЧИТАТЬ. Пока база лежит, это случается на каждом запросе, а warn и error логгера — события Sentry: поэтому одна
   строка в минуту, с числом пропущенных. */

const INTERVAL_MS = 60_000
const MAX_CAUSE_CHARS = 200

export interface ReadFailure {
  /** Адрес запроса без query: в нём бывают подписи и токены. У `readSession` его нет. */
  path: string | undefined
  cause: unknown
  /** Сколько сбоев прошло молча с прошлого отчёта. */
  suppressed: number
  /** Причина — база, а не ошибка в коде чтения. */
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

/** Отчёт о сбое чтения, не чаще раза в минуту. */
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
