/* Отказы нашего сервера. Тело ответа — `{ status, statusCode, message, data: { code?, details?, causeId? } }`: по метке `data.code`
   браузер верит, что `message` написан для человека (`./index.ts`). Грузится и в голом `bun test`.

   `HTTPError`, а не `createError` из `nuxt/server`: вне сборки тот строит ошибку h3 v1, которую обёртки `nitro/h3` считают чужой и
   отвечают без текста и кода. */

import { HTTPError } from 'nitro/h3'

import { isFields } from './fields.ts'
import type { AppErrorData } from './index.ts'

export type { AppErrorCode, AppErrorData, AppErrorDetails } from './index.ts'

export interface AppErrorOptions extends AppErrorData {
  statusCode: number
  message: string
  /** Исходная ошибка: в ответ не уходит, в Sentry видна связанной. */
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
  /* Не параметром конструктора: с причины h3 берёт `statusText`, заголовки и `unhandled` — заголовки чужого API уехали бы в наш
     ответ, а `unhandled` спрятал бы наш текст. Без причины h3 кладёт сюда свои параметры. */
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
 * Запись не должна была измениться с тех пор, как её прочла форма: 409 `STALE_RECORD`. `expected` — `updatedAt` из тела запроса. Его нет —
 * проверки нет: та же ручка служит и переключателю в строке таблицы.
 *
 * Между этой сверкой и записью успевает вклиниться другой запрос. Где это важно, повторите условие в самом `UPDATE … WHERE updated_at = …`,
 * а на ноль строк бросьте `staleRecordError()`.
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

/** Сбой, о котором человеку нечего сказать: `causeId` из ответа находит его в журнале. */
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

/* Нарушение уникальности в ошибке драйвера: postgres.js кладёт SQLSTATE в `code`, Bun.SQL — в `errno`, drizzle заворачивает ошибку
   драйвера в `cause`. */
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
 * Повтор записи упёрся в уникальный индекс: 409 `ALREADY_EXISTS` вместо 500, текст — по имени индекса или ограничения. Не то
 * нарушение — `undefined`: ошибку бросают дальше как есть.
 */
export function conflictFromUnique(error: unknown, messages: Record<string, string> = {}) {
  const violation = uniqueViolation(error)
  if (!violation) return undefined
  const message = Object.hasOwn(messages, violation.constraint)
    ? messages[violation.constraint]!
    : 'Такая запись уже есть'
  return createAppError({ statusCode: 409, message, code: 'ALREADY_EXISTS', cause: error })
}
