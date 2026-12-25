import { sessionProblem } from '../../../access/session-problem.ts'
import { isDeliberateRefusal } from './http-error.ts'

interface ApiFailure extends Error {
  status?: number
  data?: unknown
}

/* An API refusal: the `FetchError` itself or a Nuxt error made from it (`useFetch().error`, error page).
   The latter looks like `createError`. */
const isApiFailure = (error: Error): error is ApiFailure =>
  [error, error.cause].some((link) => link instanceof Error && link.name === 'FetchError')

/**
 * A refusal that the SDK must not report on its own, wherever it catches it (Vue handler, dropped promise, console): 4xx from
 * `createError` (no permission for the page, no such address) and API refusals about the session. Other API refusals remain events:
 * a 403 is a button that should not have been shown, and a gateway 503 is seen only by the browser.
 */
export function isExpectedRefusal(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return isApiFailure(error) ? sessionProblem(error.status, error.data) !== undefined : isDeliberateRefusal(error)
}
