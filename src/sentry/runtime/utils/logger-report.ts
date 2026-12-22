import type * as SentryCore from '@sentry/core'

import { SECRETS, applyRules } from '../../privacy.ts'
import { clip } from './clip.ts'

/* Что оба логгера отправляют в Sentry по `warn` и `error`. Issue заводит сам логгер, а не `captureConsoleIntegration`: та склеивает
   аргументы через `String()`, и вместо причины в заголовке стоит `[object Object]`.

   Есть `Error` среди аргументов — уходит он, со своим стеком. Иначе — сообщение `[тег] текст: причина` со стеком места вызова.
   Fingerprint не задаётся: Sentry группирует по стеку, поэтому id или адрес в тексте не дробят issue на сотни. */

/* Функции берутся у пакета, которым приложение делает init: своя копия `@sentry/core` при расхождении версий держит свой клиент, и
   события молча уходили бы в пустоту. */
export type ReportingSdk = Pick<
  typeof SentryCore,
  'addBreadcrumb' | 'captureException' | 'getCurrentScope' | 'isEnabled'
>

export type LogMethod = (message: string, ...args: unknown[]) => void

const CAUSE_MAX_LENGTH = 120
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu

/** Аргументы чужие, и логгер не должен ронять вызывающего: отозванный Proxy бросает уже на `instanceof`, геттер — при чтении. */
export function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/* Причина без `Error` — поле `error` первого обычного объекта: `logger.error('шина', { error: text })`. */
function causeFromFields(args: readonly unknown[]): unknown {
  const fields = args.find((arg) => isPlainObject(arg))
  const cause = isPlainObject(fields) ? fields.error : undefined
  return typeof cause === 'object' && cause !== null && 'message' in cause ? cause.message : cause
}

/** `[тег] текст: причина`. Причина — первая строка, без UUID и не длиннее 120 знаков: заголовок читают люди. Секреты уходят раньше обрезки:
 *  половину токена правило уже не узнало бы. */
function titleOf(tag: string, message: string, cause: unknown): string {
  const [firstLine = ''] = typeof cause === 'string' ? cause.trim().split(/\r?\n/u, 1) : []
  const line = applyRules(firstLine, SECRETS).replaceAll(UUID, '<uuid>').replaceAll(/\s+/gu, ' ').trim()
  if (line === '') return `[${tag}] ${message}`
  return `[${tag}] ${message}: ${line.length > CAUSE_MAX_LENGTH ? `${clip(line, CAUSE_MAX_LENGTH - 1)}…` : line}`
}

/**
 * Крошка и одно событие на вызов логгера. Крошка кладётся явно: строка логгера идёт в консоль мимо SDK.
 * `caller` — метод логгера: стек события начинается с того, кто его вызвал.
 */
export function reportProblem(
  sdk: ReportingSdk,
  level: 'warning' | 'error',
  tag: string,
  message: string,
  args: unknown[],
  caller: LogMethod,
): void {
  if (!sdk.isEnabled()) return
  const error = attempt(() => args.find((arg) => arg instanceof Error))
  const title = titleOf(tag, message, error === undefined ? attempt(() => causeFromFields(args)) : error.message)
  sdk.addBreadcrumb({ category: tag, message: title, level, data: args.length > 0 ? { args } : undefined })
  if (error !== undefined) {
    sdk.captureException(error, { level, tags: { source: tag }, extra: { logger: `[${tag}] ${message}`, args } })
    return
  }
  const syntheticException = new Error('logger call site')
  /* Метода нет в Firefox: там кадры логгера остаются, но место вызова ниже них всё равно различает события. */
  Error.captureStackTrace?.(syntheticException, caller)
  /* Метод scope, а не `Sentry.captureMessage`: только он принимает свой стек. */
  sdk.getCurrentScope().captureMessage(title, level, {
    syntheticException,
    captureContext: { level, tags: { source: tag }, extra: { message, args } },
  })
}
