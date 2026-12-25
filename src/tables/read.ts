/* ONE READ for rows, labels and select search: the project's transport or `$fetch` with retries,
   and one deadline for all of it. */

import { MalformedResponseError } from '../errors/index.ts'
import { retryRead } from '../query/retry.ts'

export interface ReadOptions {
  query: Record<string, unknown>
  signal: AbortSignal
}

/** Custom transport instead of `$fetch`: your own API client, extra headers. Retries and response shape are then its responsibility. */
export type ReadRequest<T> = (url: string, options: ReadOptions) => Promise<T>

type Fetch = (url: string, options: ReadOptions & { retry: 0 }) => Promise<unknown>

/**
 * The app's `$fetch`. Without `retry: 0`, ofetch retries would stack on top of the `retryRead` retries.
 * `onPause(true, error)`: the attempt failed, and a pause follows if retrying; `onPause(false)`: an attempt is in progress.
 */
export function fetchRead<T>(
  isShape: (body: unknown) => body is T,
  onPause?: (paused: boolean, error?: unknown) => void,
): ReadRequest<T> {
  return (url, { query, signal }) =>
    retryRead(
      async () => {
        onPause?.(false)
        /* Nuxt puts its `$fetch` into `globalThis`, and the package has no auto-import. Via `object`: the project declares a type
           for `$fetch`, and it does not convert to ours. */
        const scope: object = globalThis
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the `$fetch` type is declared by Nuxt */
        const appFetch = Reflect.get(scope, '$fetch') as Fetch
        try {
          const body = await appFetch(url, { query, signal, retry: 0 })
          /* Truncated JSON parses into a string without an error: this is a broken connection, not a response. */
          if (!isShape(body)) throw new MalformedResponseError('ответ не той формы')
          return body
        } catch (error) {
          onPause?.(true, error)
          throw error
        }
      },
      { signal },
    )
}

const DEADLINE_MS = 20_000

/**
 * The deadline uses its own signal: the ofetch `timeout` is cleared once the response headers arrive and is not set again on
 * a retry, so a hung body would be awaited forever. A race against the deadline promise also frees a transport that
 * ignores the signal.
 */
export async function withDeadline<T>(
  controller: AbortController,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const { signal } = controller
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  const expire = () => controller.abort(new DOMException('Сервер не ответил в срок', 'TimeoutError'))
  let left = DEADLINE_MS
  let since: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  /* Only on-screen time counts: in a hidden tab `retryRead` waits for the return, and the deadline would expire before it. */
  function count(): void {
    clearTimeout(timer)
    if (since !== undefined) left -= Date.now() - since
    since = undefined
    if (globalThis.document?.visibilityState === 'hidden') return
    since = Date.now()
    timer = setTimeout(expire, left)
  }
  count()
  globalThis.document?.addEventListener('visibilitychange', count)
  try {
    return await Promise.race([run(signal), aborted])
  } finally {
    clearTimeout(timer)
    globalThis.document?.removeEventListener('visibilitychange', count)
  }
}
