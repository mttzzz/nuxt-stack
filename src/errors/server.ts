/* Refusals of our server. The response body is
   `{ status, statusCode, message, data: { code?, details?, causeId? } }`: by the `data.code` mark
   the browser trusts that `message` is written for a person (`./index.ts`). Loads in bare `bun test` too.

   `HTTPError`, not `createError` from `nuxt/server`: outside a build the latter constructs an h3 v1 error,
   which the `nitro/h3` wrappers treat as foreign and answer without the text and the code. */

import { HTTPError } from 'nitro/h3'

import { isFields } from './fields.ts'
import type { AppErrorData } from './index.ts'

export type { AppErrorCode, AppErrorData, AppErrorDetails } from './index.ts'

export interface AppErrorOptions extends AppErrorData {
  statusCode: number
  message: string
  /** The original error: not sent in the response, visible in Sentry as a linked one. */
  cause?: unknown
  fatal?: boolean
}

type ExtraOptions = Omit<AppErrorOptions, 'message' | 'statusCode'>

export function createAppError({ statusCode, message, code, details, causeId, cause, fatal }: AppErrorOptions) {
  const error = new HTTPError({
    status: statusCode,
    message,
    ...((code || details || causeId) && {
      data: { ...(code && { code }), ...(details && { details }), ...(causeId && { causeId }) },
    }),
    body: { statusCode },
  })
  /* Not via a constructor parameter: h3 takes `statusText`, headers and `unhandled` from the cause, so
     a foreign API's headers would leak into our response, and `unhandled` would hide our text. Without a cause
     h3 puts its own parameters here. */
  return Object.assign(error, { cause }, fatal !== undefined && { fatal })
}

export function badRequestAppError(message: string, options: ExtraOptions = {}) {
  return createAppError({ statusCode: 400, message, code: 'BAD_REQUEST', ...options })
}

export function unauthorizedAppError(message = 'Требуется авторизация', options: ExtraOptions = {}) {
  return createAppError({ statusCode: 401, message, code: 'UNAUTHORIZED', ...options })
}

export function forbiddenAppError(message = 'Недостаточно прав для выполнения операции', options: ExtraOptions = {}) {
  return createAppError({ statusCode: 403, message, code: 'FORBIDDEN', ...options })
}

export function notFoundAppError(message: string, options: ExtraOptions = {}) {
  return createAppError({ statusCode: 404, message, code: 'NOT_FOUND', ...options })
}

export function conflictAppError(message: string, options: ExtraOptions = {}) {
  return createAppError({ statusCode: 409, message, code: 'CONFLICT', ...options })
}

/**
 * The record must not have changed since the form read it: 409 `STALE_RECORD`. `expected` is `updatedAt` from the request body. If it is
 * absent, there is no check: the same endpoint also serves the toggle in a table row.
 *
 * Another request can slip in between this check and the write. Where that matters, repeat the condition in the
 * `UPDATE … WHERE updated_at = …` itself, and on zero rows throw `staleRecordError()`.
 */
export function assertNotStale(
  current: Date | string | null | undefined,
  expected: Date | string | null | undefined,
): void {
  if (!current || !expected) return
  if (new Date(current).getTime() !== new Date(expected).getTime()) throw staleRecordError()
}

export function staleRecordError() {
  return conflictAppError('Запись была изменена другим пользователем. Обновите данные и попробуйте снова.', {
    code: 'STALE_RECORD',
  })
}

export function validationAppError(message = 'Ошибка валидации', options: ExtraOptions = {}) {
  return createAppError({ statusCode: 422, message, code: 'VALIDATION_ERROR', ...options })
}

/** A failure there is nothing to tell the user about: `causeId` from the response finds it in the log. */
export function internalAppError(
  logger: { error: (message: string, ...args: unknown[]) => void },
  error: unknown,
  message = 'Произошла внутренняя ошибка. Попробуйте позже.',
  options: Omit<ExtraOptions, 'causeId' | 'code'> = {},
) {
  const causeId = crypto.randomUUID()
  logger.error(`Unexpected application error [${causeId}]`, error)
  return createAppError({ statusCode: 500, message, causeId, code: 'INTERNAL_ERROR', cause: error, ...options })
}

/* A uniqueness violation in a driver error: postgres.js puts SQLSTATE into `code`, Bun.SQL into `errno`,
   drizzle wraps the driver error in `cause`. */
function uniqueViolation(error: unknown): { constraint: string } | undefined {
  let current = error
  for (let depth = 0; depth < 5 && isFields(current); depth += 1) {
    const { code, errno, constraint_name: named, constraint, cause } = current
    if (code === '23505' || errno === '23505') return { constraint: String(named ?? constraint) }
    current = cause
  }
  return undefined
}

/**
 * A repeated write hit a unique index: 409 `ALREADY_EXISTS` instead of 500, the message is chosen by the name
 * of the index or constraint. Some other violation gives `undefined`: the error is rethrown as is.
 */
export function conflictFromUnique(error: unknown, messages: Record<string, string> = {}) {
  const violation = uniqueViolation(error)
  if (!violation) return undefined
  const message = Object.hasOwn(messages, violation.constraint)
    ? messages[violation.constraint]!
    : 'Такая запись уже есть'
  return createAppError({ statusCode: 409, message, code: 'ALREADY_EXISTS', cause: error })
}
