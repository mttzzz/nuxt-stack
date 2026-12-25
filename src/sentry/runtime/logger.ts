import { addBreadcrumb, captureException, getCurrentScope, isEnabled } from '@sentry/bun'
import { consoleSandbox } from '@sentry/core'

import { nativeConsole } from './utils/line-console.ts'
import { siteOf } from './utils/log-call.ts'
import { type LogMethod, type ReportingSdk, reportProblem } from './utils/logger-report.ts'
import { printable, printableLine } from './utils/server-text.ts'

export { createLogThrottle } from './utils/log-throttle.ts'

/* Серверный логгер. `debug` в проде молчит, `info` — строка и крошка для следующих событий, `warn` и `error` — ещё и issue. */

export interface Logger {
  debug: LogMethod
  info: LogMethod
  warn: LogMethod
  error: LogMethod
}

const sdk: ReportingSdk = { addBreadcrumb, captureException, getCurrentScope, isEnabled }
const isProduction = process.env.NODE_ENV === 'production'
const loggers = new Map<string, Logger>()

/* Мимо инструментирования консоли: иначе `captureConsoleIntegration` завела бы по той же строке второй issue. */
function print(method: keyof Logger, tag: string, message: string, args: unknown[]): void {
  const values = [message, ...args]
  const line = isProduction ? [printableLine(values)] : values.map((value) => printable(value, method))
  consoleSandbox(() => {
    nativeConsole(method)(`[${tag}]`, ...line)
  })
}

export function createLogger(tag: string): Logger {
  const existing = loggers.get(tag)
  if (existing !== undefined) return existing

  const logger: Logger = {
    debug(message, ...args) {
      if (!isProduction) print('debug', tag, message, args)
    },
    info(message, ...args) {
      print('info', tag, message, args)
      if (isEnabled()) {
        addBreadcrumb({ category: tag, message, level: 'info', data: args.length > 0 ? { args } : undefined })
      }
    },
    warn(message, ...args) {
      reportProblem(sdk, { level: 'warning', tag, message, args }, () => siteOf(logger.warn))
      print('warn', tag, message, args)
    },
    error(message, ...args) {
      reportProblem(sdk, { level: 'error', tag, message, args }, () => siteOf(logger.error))
      print('error', tag, message, args)
    },
  }
  loggers.set(tag, logger)
  return logger
}
