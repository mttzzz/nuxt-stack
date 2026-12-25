import { lineOf } from './utils/log-call.ts'
import type { LogMethod } from './utils/logger-report.ts'
import { outlet } from './utils/outlet.ts'

/* Логгер браузера: те же правила, что у серверного, но только `warn` и `error`. */

export interface ClientLogger {
  warn: LogMethod
  error: LogMethod
}

const loggers = new Map<string, ClientLogger>()

export function createLogger(tag: string): ClientLogger {
  const existing = loggers.get(tag)
  if (existing !== undefined) return existing

  function methodOf(method: keyof ClientLogger, level: 'warning' | 'error'): LogMethod {
    return function write(message, ...args) {
      outlet.take?.({ level, ...lineOf(write, message, args, tag) })
      outlet.print(method, [`[${tag}]`, message, ...args])
    }
  }

  const logger: ClientLogger = { warn: methodOf('warn', 'warning'), error: methodOf('error', 'error') }
  loggers.set(tag, logger)
  return logger
}
