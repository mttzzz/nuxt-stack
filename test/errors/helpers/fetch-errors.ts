/* Настоящая `FetchError`, построенная так, как это делает ofetch: там, где сеть и браузер тесту не нужны. */

import { createFetchError } from 'ofetch'

/** Сервер ответил отказом с этим телом. */
export function refused(status: number, body: unknown, method = 'GET') {
  const response = Object.assign(new Response(null, { status }), { _data: body })
  return createFetchError({ request: '/api/items', options: { method, headers: new Headers() }, response })
}

/** Ответа не было: `fetch` бросил эту причину. */
export function unanswered(cause: Error, { method = 'GET', signal }: { method?: string; signal?: AbortSignal } = {}) {
  return createFetchError({
    request: '/api/items',
    options: { method, headers: new Headers(), ...(signal && { signal }) },
    error: cause,
  })
}
