/* OPERATION KEY IN THE BROWSER: one per user action, not per `fetch`. A resend by the browser itself, a retry
   after a dropped connection and a double click reach the server with one key, and it does not do the work
   twice (`./index.ts`). */

import { readonly, shallowRef } from 'vue'

import { KEY_HEADER, OUTCOME_HEADER } from './headers.ts'

export interface OperationOptions {
  /** POST by default. */
  method?: string
  query?: Record<string, unknown>
  body?: unknown
  /** The operation key is added to them. */
  headers?: HeadersInit
  signal?: AbortSignal
  timeout?: number
}

/** What the transport receives: the method is set, the operation key is among the headers. */
export interface OperationRequestOptions extends OperationOptions {
  method: string
  headers: Record<string, string>
}

/** A custom transport instead of `$fetch`: upload with progress, your own API client. On failure it throws
 * an error with the response (`error.response`). */
export type OperationRequest<T> = (url: string, options: OperationRequestOptions) => Promise<T>

interface UnsettledKey {
  key: string
  /** When the last attempt failed; `Infinity`: still in flight, and a large upload runs even longer than the key lifetime. */
  at: number
}

/* Keys of actions whose outcome the tab does not know: from sending until success or a failure marked with an outcome. They are shared
   by the whole tab: the form was closed, opened again and the same thing was sent. */
const tabKeys = new Map<string, UnsettledKey>()
/* One person does not accumulate this many unsettled actions: beyond this the oldest one is forgotten. */
const MAX_KEYS = 100
/* The server remembers the outcome for a day, but the tab keeps the key only briefly: a browser retry arrives within seconds, a person's
   retry within minutes. The same action an hour later is already a new one («ок» in a chat), and the previous response would pass off
   something not performed as done. */
const KEY_LIFE_MS = 10 * 60_000

/* The content of anything that can be compared by its content: JSON values, `FormData`, `URLSearchParams`,
   files. `undefined` means it cannot be compared this way: a buffer, a stream, `Map`, `Set`, `Blob` and a
   foreign class are empty or indistinguishable in JSON, and two different bodies would merge into one action.
   A file with a modification time later than the page opening cannot be compared this way either: code could
   have built it (this is how any file chunk is put into `FormData`), and chunks of one file cannot be told
   apart by this time. */
function contentOf(value: unknown): string | undefined {
  let readable = true
  const content = JSON.stringify([value], (_, item: unknown) => {
    if (item instanceof File) {
      readable &&= item.lastModified < performance.timeOrigin
      return [item.name, item.size, item.type, item.lastModified]
    }
    if (item instanceof FormData || item instanceof URLSearchParams) return [...item]
    const prototype: unknown =
      typeof item === 'object' && item !== null && !Array.isArray(item) ? Object.getPrototypeOf(item) : null
    const isPlain = prototype === null || prototype === Object.prototype
    if (isPlain && typeof item !== 'bigint' && typeof item !== 'function' && typeof item !== 'symbol') return item
    readable = false
    return null
  })
  return readable ? content : undefined
}

/* What cannot be compared by content counts as the same only if it is the same object: a double click and a
   retry with that object go with one key. */
const objects = new WeakMap<object, number>()
let lastObject = 0

/* An action is the method, the URL with query and the body. Headers are not part of it: a new token does
   not make a retry a different action. */
function identityOf(url: string, method: string, { query, body }: OperationOptions): string {
  const [ofQuery, ofBody] = [query, body].map((value: unknown) => {
    const content = contentOf(value)
    if (content !== undefined) return content
    const object: object = Object(value)
    let number = objects.get(object)
    if (number === undefined) objects.set(object, (number = ++lastObject))
    return { object: number }
  })
  return JSON.stringify([method, url, ofQuery, ofBody])
}

/* The server marked the failure as this key's outcome (`./index.ts`). Everything else (a dropped
   connection, the gateway, a session 503, a limit, a database failure) keeps the key: a retry with the old
   one will not perform anything twice, and a changed body gets a new one anyway. The header is visible on
   the response in `FetchError`. */
export function isOutcome(error: unknown): boolean {
  const response = typeof error === 'object' && error !== null && 'response' in error ? error.response : undefined
  return response instanceof Response && response.headers.has(OUTCOME_HEADER)
}

/** A key of an action. Not `randomUUID`: it is not available on `http`. */
export const newKey = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * A write that must not be performed twice:
 *
 *     const { run, isRunning } = useOperation()
 *     const order = await run<Order>('/api/orders', { body: input })
 *     await run(`/api/orders/${id}/files`, { body: form }, (url, options) => upload(url, options))
 *
 * Without the third argument the request goes through the app's `$fetch`.
 */
export function useOperation() {
  /* On the server (SSR) the module is shared by all people: there the keys belong to this call only. */
  const keys = import.meta.server ? new Map<string, UnsettledKey>() : tabKeys
  const running = new Map<string, Promise<unknown>>()
  const isRunning = shallowRef(false)

  function remember(id: string, key: string, at: number): void {
    keys.delete(id)
    keys.set(id, { key, at })
    if (keys.size > MAX_KEYS) keys.delete(keys.keys().next().value!)
  }

  async function run<T = unknown>(
    url: string,
    options: OperationOptions = {},
    request?: OperationRequest<T>,
  ): Promise<T> {
    const method = (options.method ?? 'POST').toUpperCase()
    const id = identityOf(url, method, options)
    const joined = running.get(id)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- one action has one response type */
    if (joined) return joined as Promise<T>

    const known = keys.get(id)
    const key = known !== undefined && Date.now() - known.at < KEY_LIFE_MS ? known.key : newKey()
    /* Before sending: a reopened form must get the same key while this request is still in flight. */
    remember(id, key, Number.POSITIVE_INFINITY)
    /* A newer key may already be stored for the action: we do not forget a key that is not ours. */
    const forget = () => {
      if (keys.get(id)?.key === key) keys.delete(id)
    }
    /* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller names the response type, as with `$fetch<T>` */
    const send = request ?? (Reflect.get(globalThis, '$fetch') as OperationRequest<T>)
    const headers = { ...Object.fromEntries(new Headers(options.headers)), [KEY_HEADER]: key }
    const attempt = (async () => send(url, { ...options, method, headers }))()
      .then(
        (result) => {
          forget()
          return result
        },
        (error: unknown) => {
          /* Another instance may have already closed this key with its own success: we restore the uncertainty. */
          if (isOutcome(error)) forget()
          else remember(id, key, Date.now())
          throw error
        },
      )
      .finally(() => {
        running.delete(id)
        isRunning.value = running.size > 0
      })
    running.set(id, attempt)
    isRunning.value = true
    return attempt
  }

  return { run, isRunning: readonly(isRunning) }
}
