/* THE CONNECTION CLOSED, THERE WAS NO RESPONSE. The server closes a keep-alive connection, and at the same
   instant Bun's pool hands it to a request. Bun itself resends GET, HEAD, PUT and DELETE in this race, but not
   POST and PATCH (oven-sh/bun#45138). Once upstream fixes it, remove this module and its calls.

   A retry cannot tell whether the request reached the server: a drop without a response means both "not
   accepted" and "accepted, but the response was lost". The caller is responsible for the safety of the second
   request: the effect is idempotent or the cost of a repeat is acceptable. */

/* `ECONNRESET`: Bun's fetch, on both FIN and RST; `ERR_REDIS_CONNECTION_CLOSED`: Bun's RedisClient. */
const CONNECTION_CLOSED_CODES: Readonly<Record<string, true>> = {
  ECONNRESET: true,
  ERR_REDIS_CONNECTION_CLOSED: true,
}

const NOT_CONNECTED_CODES: Readonly<Record<string, true>> = {
  ECONNREFUSED: true,
  ENOTFOUND: true,
  EAI_AGAIN: true,
  EHOSTUNREACH: true,
  ENETUNREACH: true,
}

/* Chains are shorter than three (ofetch puts the fetch error into `cause`), and the ceiling prevents looping on a circular cause. */
const CAUSE_DEPTH = 4

/* `'code' in error`, not an own property: Bun's RedisError keeps `code` on the prototype. The message text is not used as a sign. */
function hasCode(error: unknown, codes: Readonly<Record<string, true>>): boolean {
  let current = error
  for (let depth = 0; depth < CAUSE_DEPTH && typeof current === 'object' && current !== null; depth += 1) {
    const code = 'code' in current ? current.code : undefined
    if (typeof code === 'string' && Object.hasOwn(codes, code)) return true
    current = 'cause' in current ? current.cause : undefined
  }
  return false
}

/** The connection was closed under the request, there was no response: the request's outcome is unknown. */
export const isConnectionClosed = (error: unknown): boolean => hasCode(error, CONNECTION_CLOSED_CODES)

/** The connection did not open: the request definitely did not reach the server. */
export const isNotConnected = (error: unknown): boolean => hasCode(error, NOT_CONNECTED_CODES)

export interface FreshAttempt {
  /** Retry: the connection is opened bypassing the pool (`keepalive: false` in fetch and ofetch). */
  readonly fresh: boolean
  /** How much of the deadline the attempt has left, ms; without `budgetMs`, `Infinity`. */
  readonly leftMs: number
}

export interface RetryOnFreshConnectionOptions<T> {
  /** Deadline for both attempts together, ms: the retry gets the remainder, so the call's worst case does not grow. */
  budgetMs?: number
  /** Whether to retry after a failure; by default, `isConnectionClosed`. */
  retryError?: (error: unknown) => boolean
  /** Whether to retry after a value (an error response that is not an exception); by default, never. */
  retryValue?: (value: T) => boolean
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** One attempt and at most one retry, on a fresh connection and within the remaining time. */
export async function retryOnFreshConnection<T>(
  attempt: (attempt: FreshAttempt) => Promise<T>,
  options: RetryOnFreshConnectionOptions<T> = {},
): Promise<T> {
  const { budgetMs = Number.POSITIVE_INFINITY, retryError = isConnectionClosed, retryValue } = options
  const startedAt = performance.now()
  let first: Outcome<T>
  try {
    first = { ok: true, value: await attempt({ fresh: false, leftMs: budgetMs }) }
  } catch (error) {
    first = { ok: false, error }
  }
  const leftMs = Math.floor(budgetMs - (performance.now() - startedAt))
  const worthRetrying = first.ok ? retryValue?.(first.value) === true : retryError(first.error)
  if (worthRetrying && leftMs >= 1) return attempt({ fresh: true, leftMs })
  if (first.ok) return first.value
  throw first.error
}
