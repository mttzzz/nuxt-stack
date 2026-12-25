/* Rejections by which the tab decides whether the session is alive. The code identifies them, not the status: a 503 can also be a real
   failure, a 401 can be someone else's. */
export const UNAUTHORIZED = 'UNAUTHORIZED'
export const SESSION_UNAVAILABLE = 'SESSION_UNAVAILABLE'

/* No mention of the session or the database: the person needs to know one thing, to retry later. */
export const SESSION_UNAVAILABLE_MESSAGE = 'Сервис временно недоступен, попробуйте ещё раз через минуту'
export const SESSION_UNAVAILABLE_RETRY_AFTER = '5'

function codeOf(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || !('data' in body)) return undefined
  const { data } = body
  return typeof data === 'object' && data !== null && 'code' in data ? data.code : undefined
}

/** What a rejection from our API means; `body` is the parsed response JSON. `ended`: there is no session;
 *  `unavailable`: it could not be read, and the person may be signed in. Other rejections are not about
 *  the session. */
export function sessionProblem(status: number | undefined, body: unknown): 'ended' | 'unavailable' | undefined {
  const code = codeOf(body)
  if (status === 401 && code === UNAUTHORIZED) return 'ended'
  return status === 503 && code === SESSION_UNAVAILABLE ? 'unavailable' : undefined
}

/** `session`: the application could not read the session; `gateway`: the request did not reach the application. */
export type UnavailableKind = 'session' | 'gateway'

/* Our failure is a Nitro envelope with a numeric status; a gateway response (text, HTML, empty body) has none. */
const isOurEnvelope = (body: unknown): boolean =>
  typeof body === 'object' &&
  body !== null &&
  (('statusCode' in body && typeof body.statusCode === 'number') ||
    ('status' in body && typeof body.status === 'number'))

/** Whose 503 came back for a request to our API; `body` is the parsed JSON of the response, or anything at all if it is not JSON.
 *  An application 503 about something else gives `undefined`: it concerns only the caller. */
export function unavailableKind(status: number | undefined, body: unknown): UnavailableKind | undefined {
  if (status !== 503) return undefined
  if (sessionProblem(status, body) === 'unavailable') return 'session'
  return isOurEnvelope(body) ? undefined : 'gateway'
}
