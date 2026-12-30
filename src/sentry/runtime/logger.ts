import { addBreadcrumb, captureException, getCurrentScope, isEnabled } from '@sentry/bun'
import { consoleSandbox } from '@sentry/core'

import { nativeConsole } from './utils/line-console.ts'
import { siteOf } from './utils/log-call.ts'
import { type LoggedProblem, type LogMethod, type ReportingSdk, reportProblem } from './utils/logger-report.ts'
import { hiddenIn, withoutHidden } from './utils/refused-values.ts'
import { printable, printableLine } from './utils/server-text.ts'

export { createLogThrottle } from './utils/log-throttle.ts'

/* Server logger. `debug` is silent in production, `info` is a line and a breadcrumb for later events,
   `warn` and `error` are also an issue. */

export interface Logger {
  debug: LogMethod
  info: LogMethod
  warn: LogMethod
  error: LogMethod
}

const sdk: ReportingSdk = { addBreadcrumb, captureException, getCurrentScope, isEnabled }
const isProduction = process.env.NODE_ENV === 'production'
const loggers = new Map<string, Logger>()

/* Bypasses console instrumentation: otherwise `captureConsoleIntegration` would create a second issue for the same line. */
function print(method: keyof Logger, tag: string, message: string, args: unknown[]): void {
  const values = [message, ...args]
  const line = isProduction ? [printableLine(values)] : values.map((value) => printable(value, method))
  consoleSandbox(() => {
    nativeConsole(method)(`[${tag}]`, ...line)
  })
}

function report(problem: LoggedProblem, caller: LogMethod): void {
  reportProblem(
    sdk,
    problem,
    () => siteOf(caller),
    (cause) => withoutHidden(cause, hiddenIn(problem.args)),
  )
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
      report({ level: 'warning', tag, message, args }, logger.warn)
      print('warn', tag, message, args)
    },
    error(message, ...args) {
      report({ level: 'error', tag, message, args }, logger.error)
      print('error', tag, message, args)
    },
  }
  loggers.set(tag, logger)
  return logger
}
