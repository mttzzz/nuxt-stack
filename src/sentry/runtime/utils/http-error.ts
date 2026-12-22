import { sessionProblem } from '../../../access/session-problem.ts'

/* Ошибки h3 в том виде, в каком они доходят до хука `error` и до консоли. */

export interface UnhandledHttpError {
  unhandled: true
  cause?: unknown
}

export interface DeliberateHttpError extends Error {
  status?: number
  statusCode?: number
  data?: unknown
}

/** Обёртка h3 v2 вокруг непойманной ошибки. Статус и `data` она копирует с исходной, и чужой 401 на ней выглядит нашим отказом. */
export function isUnhandledHttpError(error: unknown): error is UnhandledHttpError {
  return typeof error === 'object' && error !== null && 'unhandled' in error && error.unhandled === true
}

/** Что на самом деле бросил код. h3 кладёт в `cause` обёртки либо само значение, либо объект настроек, где оно лежит глубже. */
export function thrownValue({ cause }: UnhandledHttpError): unknown {
  return isUnhandledHttpError(cause) ? cause.cause : cause
}

/**
 * Ошибка, которую код бросил намеренно: `createError` или `HTTPError`. Класс h3 v1 — копия внутри библиотеки — узнаётся по метке, как это
 * делает сам Nuxt; h3 v2 его не знает и оборачивает, хотя это такой же намеренный отказ. Любая другая ошибка со статусом (`FetchError`
 * внешнего API) намеренной не считается.
 */
export function deliberateHttpError(error: unknown): DeliberateHttpError | undefined {
  const thrown = isUnhandledHttpError(error) ? error.cause : error
  if (!(thrown instanceof Error) || isUnhandledHttpError(thrown)) return undefined
  return thrown.name === 'HTTPError' || Reflect.get(thrown.constructor, '__h3_error__') === true ? thrown : undefined
}

/**
 * Намеренный отказ клиенту: 4xx из `createError` и 503 «сессию не прочитать» (`/access`). Второй приходит на каждый запрос, пока лежит база,
 * а о самом сбое раз в минуту сообщает чтение сессии.
 */
export function isDeliberateRefusal(error: unknown): boolean {
  const thrown = deliberateHttpError(error)
  const status = thrown?.status ?? thrown?.statusCode ?? 0
  /* `data` у ошибки — на том же месте, что и в теле ответа. */
  return (status >= 400 && status < 500) || sessionProblem(status, thrown) === 'unavailable'
}
