/* A real `FetchError`, built the way ofetch does it: for where the test needs no network or browser. */

import { createFetchError } from 'ofetch'

/** The server refused with this body. */
export function refused(status: number, body: unknown, method = 'GET') {
  const response = Object.assign(new Response(null, { status }), { _data: body })
  return createFetchError({ request: '/api/items', options: { method, headers: new Headers() }, response })
}

/** There was no response: `fetch` threw this cause. */
export function unanswered(cause: Error, { method = 'GET', signal }: { method?: string; signal?: AbortSignal } = {}) {
  return createFetchError({
    request: '/api/items',
    options: { method, headers: new Headers(), ...(signal && { signal }) },
    error: cause,
  })
}
