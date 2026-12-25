/* BAD SERVICE: a real server on loopback and one client call to it. Each call has its own server: a retry sent after the call will not count
   toward the next one. No `bun:test`: that nothing is left hanging after a call can only be seen in an ordinary process. */
import { setTimeout as delay } from 'node:timers/promises'

/** What the service answers to any request. */
export type Answer = () => Response | Promise<Response>

/** What a person will see: the client's answer or the words of its error. */
export type Outcome = { value: unknown } | { error: string }

interface Seen {
  /** Method and path with query: a retry is recognized by them. */
  target: string
  at: number
  /** Absent: the service has not answered yet. */
  status: number | undefined
  retryAfterMs: number
}

export interface Visit {
  /** Absent: the client said nothing within the allotted time. */
  outcome: Outcome | undefined
  requests: Seen[]
}

const TICK_MS = 25
/* Longer than any client waits by itself: a pause cut to its own limit shows as well as one that was not read at all. */
const RETRY_AFTER_S = 60
const HTML = { headers: { 'content-type': 'text/html; charset=utf-8' } }

export const DOWN: Answer = () => new Response('Service Unavailable', { status: 503 })
export const GATEWAY_TIMEOUT: Answer = () => new Response('Gateway Timeout', { status: 504 })
export const BUSY: Answer = () =>
  new Response('Too Many Requests', { status: 429, headers: { 'retry-after': String(RETRY_AFTER_S) } })
export const PAGE: Answer = () => new Response('<!doctype html><title>Вход</title><p>Войдите, чтобы продолжить', HTML)
export const SILENCE: Answer = () => Promise.withResolvers<Response>().promise

/** Headers immediately, then the body one space at a time and without end: a timeout that ends
 * at the headers or counts silence won't fire here. */
export const drip =
  (healthy: () => Response): Answer =>
  () => {
    const body = new ReadableStream({
      async pull(controller) {
        controller.enqueue(new Uint8Array([32]))
        await delay(TICK_MS)
      },
    })
    return new Response(body, healthy())
  }

/** Half of the body and a dropped connection. */
export const tear =
  (healthy: () => Response): Answer =>
  async () => {
    const whole = await healthy().bytes()
    const body = new ReadableStream({
      async start(controller) {
        controller.enqueue(whole.subarray(0, Math.ceil(whole.length / 2)))
        /* An immediate drop would overtake even that half. */
        await delay(TICK_MS)
        /* Bun would print the reason into the test output. */
        controller.error()
      },
    })
    return new Response(body, healthy())
  }

/** The same JSON with different field names. The path is written as in jq: `.items[].name`. */
function renameFields(json: unknown, nameOf: (key: string, path: string) => string, path = ''): unknown {
  if (Array.isArray(json)) return json.map((item) => renameFields(item, nameOf, `${path || '.'}[]`))
  if (typeof json !== 'object' || json === null) return json
  return Object.fromEntries(
    Object.entries(json).map(([key, value]) => {
      const own = `${path}.${key}`
      return [nameOf(key, own), renameFields(value, nameOf, own)]
    }),
  )
}

/** Field → the response with only that field renamed: in a list, in all rows together, as the service does it. */
export function renamings(json: unknown): Map<string, unknown> {
  const fields = new Set<string>()
  renameFields(json, (key, path) => {
    fields.add(path)
    return key
  })
  return new Map(
    [...fields].map((field) => [field, renameFields(json, (key, path) => (path === field ? `${key}_new` : key))]),
  )
}

async function outcomeOf(call: (baseUrl: string) => Promise<unknown>, { origin, host }: URL): Promise<Outcome> {
  try {
    return { value: await call(origin) }
  } catch (error) {
    /* The port is new every time, but the words shown to a person are the same. */
    return { error: (error instanceof Error ? error.message : String(error)).replaceAll(host, 'служба') }
  }
}

/** One client call to a service that answers `answer` to everything. */
export async function visit(
  call: (baseUrl: string) => Promise<unknown>,
  answer: Answer,
  withinMs: number,
): Promise<Visit> {
  const requests: Seen[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    /* By default the server itself drops the connection after ten seconds of silence, and a client without
       a timeout would pass for one with it. */
    idleTimeout: 0,
    async fetch({ method, url }) {
      const { pathname, search } = new URL(url)
      const seen: Seen = {
        target: `${method} ${pathname}${search}`,
        at: performance.now(),
        status: undefined,
        retryAfterMs: 0,
      }
      requests.push(seen)
      const response = await answer()
      seen.status = response.status
      seen.retryAfterMs = Number(response.headers.get('retry-after')) * 1000 || 0
      return response
    },
  })
  const said = outcomeOf(call, server.url)
  let outcome: Outcome | undefined
  /* In steps, not one timer: while the process was stalled, the deadline expired both for the client
     and for us, and the timer would get ahead of the failure the client is ready to report. */
  for (let left = withinMs; left > 0 && outcome === undefined; left -= TICK_MS) {
    outcome = await Promise.race([said, delay(TICK_MS, undefined)])
  }
  /* With `true`: a client that did not close the connection would keep both it and the server alive. */
  await server.stop(true)
  return { outcome, requests }
}
