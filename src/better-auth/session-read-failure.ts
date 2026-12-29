import { isDatabaseFailure } from '../access/server/database-failure.ts'
import { SESSION_UNAVAILABLE, SESSION_UNAVAILABLE_RETRY_AFTER } from '../access/session-problem.ts'
import { say } from '../words/errors/index.ts'

/**
 * `.catch` for reading the user inside `customSession`. Better Auth calls this callback outside its own
 * error handling, and a database failure would leave `/api/auth/get-session` as an empty 500 and two Sentry
 * events per request. With it, the response is the same 503 as from protected endpoints. An error that is
 * not from the database passes through unchanged.
 */
export function rethrowSessionReadFailure(error: unknown): never {
  if (!isDatabaseFailure(error)) throw error
  /* Better Auth recognizes its own error by name: importing its class would pull `better-auth` into the package's dependencies. */
  throw Object.assign(new Error(say.refusals.SESSION_UNAVAILABLE, { cause: error }), {
    name: 'APIError',
    status: 'SERVICE_UNAVAILABLE',
    statusCode: 503,
    body: { message: say.refusals.SESSION_UNAVAILABLE, code: SESSION_UNAVAILABLE },
    headers: { 'retry-after': SESSION_UNAVAILABLE_RETRY_AFTER },
  })
}
