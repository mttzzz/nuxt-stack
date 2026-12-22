import { sessionProblem } from '../../../access/session-problem.ts'
import { isDeliberateRefusal } from './http-error.ts'

interface ApiFailure extends Error {
  status?: number
  data?: unknown
}

/* Отказ API: сама `FetchError` или ошибка Nuxt, сделанная из неё (`useFetch().error`, страница ошибки). Вторая похожа на `createError`. */
const isApiFailure = (error: Error): error is ApiFailure =>
  [error, error.cause].some((link) => link instanceof Error && link.name === 'FetchError')

/**
 * Отказ, о котором SDK сам сообщать не должен, где бы он его ни поймал — в обработчике Vue, в брошенном промисе, в консоли: 4xx из
 * `createError` (нет права на страницу, нет такого адреса) и отказы API о сессии. Другие отказы API остаются событиями: 403 — это кнопка,
 * которую не должны были показать, а 503 шлюза видит только браузер.
 */
export function isExpectedRefusal(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return isApiFailure(error) ? sessionProblem(error.status, error.data) !== undefined : isDeliberateRefusal(error)
}
