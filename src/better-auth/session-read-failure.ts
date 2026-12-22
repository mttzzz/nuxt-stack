import { isDatabaseFailure } from '../access/server/database-failure.ts'
import {
  SESSION_UNAVAILABLE,
  SESSION_UNAVAILABLE_MESSAGE,
  SESSION_UNAVAILABLE_RETRY_AFTER,
} from '../access/session-problem.ts'

/**
 * `.catch` для чтения пользователя внутри `customSession`. Этот колбэк Better Auth зовёт мимо своей обработки ошибок, и сбой базы уходил бы
 * из `/api/auth/get-session` пустым 500 и двумя событиями Sentry на запрос. С ним ответ — тот же 503, что и у защищённых ручек. Ошибка
 * не от базы идёт дальше как есть.
 */
export function rethrowSessionReadFailure(error: unknown): never {
  if (!isDatabaseFailure(error)) throw error
  /* Свою ошибку Better Auth узнаёт по имени: импорт её класса потянул бы `better-auth` в зависимости пакета. */
  throw Object.assign(new Error(SESSION_UNAVAILABLE_MESSAGE, { cause: error }), {
    name: 'APIError',
    status: 'SERVICE_UNAVAILABLE',
    statusCode: 503,
    body: { message: SESSION_UNAVAILABLE_MESSAGE, code: SESSION_UNAVAILABLE },
    headers: { 'retry-after': SESSION_UNAVAILABLE_RETRY_AFTER },
  })
}
