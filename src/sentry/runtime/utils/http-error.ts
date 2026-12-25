import { sessionProblem } from '../../../access/session-problem.ts'

/* h3 errors in the form in which they reach the `error` hook and the console. */

export interface UnhandledHttpError {
  unhandled: true
  cause?: unknown
}

export interface DeliberateHttpError extends Error {
  status?: number
  statusCode?: number
  data?: unknown
}

/** The h3 v2 wrapper around an uncaught error. It copies status and `data` from the original,
 *  and a foreign 401 on it looks like our refusal. */
export function isUnhandledHttpError(error: unknown): error is UnhandledHttpError {
  return typeof error === 'object' && error !== null && 'unhandled' in error && error.unhandled === true
}

/** What the code actually threw. h3 puts into the wrapper's `cause` either the value itself or an options object where it lies deeper. */
export function thrownValue({ cause }: UnhandledHttpError): unknown {
  return isUnhandledHttpError(cause) ? cause.cause : cause
}

/**
 * An error that the code threw deliberately: `createError` or `HTTPError`. The h3 v1 class (a copy inside the
 * library) is recognized by its marker, as Nuxt itself does; h3 v2 does not know it and wraps it, although it
 * is just as deliberate a refusal. Any other error with a status (a `FetchError` of an external API) is not
 * considered deliberate.
 */
export function deliberateHttpError(error: unknown): DeliberateHttpError | undefined {
  const thrown = isUnhandledHttpError(error) ? error.cause : error
  if (!(thrown instanceof Error) || isUnhandledHttpError(thrown)) return undefined
  return thrown.name === 'HTTPError' || Reflect.get(thrown.constructor, '__h3_error__') === true ? thrown : undefined
}

/**
 * A deliberate refusal to the client: a 4xx from `createError` and the 503 "the session cannot be read"
 * (`/access`). The latter comes on every request while the database is down, and the session read reports the
 * failure itself once a minute.
 */
export function isDeliberateRefusal(error: unknown): boolean {
  const thrown = deliberateHttpError(error)
  const status = thrown?.status ?? thrown?.statusCode ?? 0
  /* The error's `data` is in the same place as in the response body. */
  return (status >= 400 && status < 500) || sessionProblem(status, thrown) === 'unavailable'
}
