import { consoleSandbox } from '@sentry/core'
import { addBreadcrumb, captureException, getCurrentScope, isEnabled } from '@sentry/vue'

import { type LogMethod, type ReportingSdk, reportProblem } from './utils/logger-report.ts'

/* Логгер браузера: те же правила, что у серверного, но только `warn` и `error`. */

export interface ClientLogger {
  warn: LogMethod
  error: LogMethod
}

/* Имена поимённо, а не `import * as Sentry`: объект пространства имён, переданный значением, удерживает в сборке весь `@sentry/browser`
   вместе с replay и feedback — десятки килобайт на каждой странице. */
const sdk: ReportingSdk = { addBreadcrumb, captureException, getCurrentScope, isEnabled }
const loggers = new Map<string, ClientLogger>()

export function createLogger(tag: string): ClientLogger {
  const existing = loggers.get(tag)
  if (existing !== undefined) return existing

  function print(method: keyof ClientLogger, message: string, args: unknown[]): void {
    consoleSandbox(() => {
      console[method](`[${tag}]`, message, ...args)
    })
  }

  const logger: ClientLogger = {
    warn(message, ...args) {
      reportProblem(sdk, 'warning', tag, message, args, logger.warn)
      print('warn', message, args)
    },
    error(message, ...args) {
      reportProblem(sdk, 'error', tag, message, args, logger.error)
      print('error', message, args)
    },
  }
  loggers.set(tag, logger)
  return logger
}
