/* ПЛОХАЯ СЛУЖБА: настоящий сервер на loopback и один вызов клиента к нему. Сервер у каждого вызова свой: повтор, посланный вдогонку, не попадёт в
   счёт следующего. Без `bun:test`: что после вызова ничего не висит, видно только по обычному процессу. */
import { setTimeout as delay } from 'node:timers/promises'

/** Чем служба отвечает на любой запрос. */
export type Answer = () => Response | Promise<Response>

/** Что увидит человек: ответ клиента или слова его ошибки. */
export type Outcome = { value: unknown } | { error: string }

interface Seen {
  /** Метод и путь с query: по ним узнают повтор. */
  target: string
  at: number
  /** Нет — служба ещё не ответила. */
  status: number | undefined
  retryAfterMs: number
}

export interface Visit {
  /** Нет — за отведённое время клиент не сказал ничего. */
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

/** Заголовки сразу, а тело — по пробелу и без конца: срок, который кончился на заголовках или считает тишину, тут не сработает. */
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

/** Половина тела и обрыв соединения. */
export const tear =
  (healthy: () => Response): Answer =>
  async () => {
    const whole = await healthy().bytes()
    const body = new ReadableStream({
      async start(controller) {
        controller.enqueue(whole.subarray(0, Math.ceil(whole.length / 2)))
        /* Обрыв сразу обогнал бы и половину. */
        await delay(TICK_MS)
        /* Причину Bun напечатал бы в вывод теста. */
        controller.error()
      },
    })
    return new Response(body, healthy())
  }

/** Тот же JSON с другими именами полей. Путь — как в jq: `.items[].name`. */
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

/** Поле → ответ, где переименовано только оно: в списке — у всех строк сразу, как это делает служба. */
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
    /* Порт каждый раз новый, а слова человеку — одни. */
    return { error: (error instanceof Error ? error.message : String(error)).replaceAll(host, 'служба') }
  }
}

/** Один вызов клиента к службе, которая на всё отвечает `answer`. */
export async function visit(
  call: (baseUrl: string) => Promise<unknown>,
  answer: Answer,
  withinMs: number,
): Promise<Visit> {
  const requests: Seen[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    /* По умолчанию после десяти секунд тишины соединение рвёт сам сервер, и клиент без срока сошёл бы за клиента со сроком. */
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
  /* Шагами, а не одним таймером: пока процесс стоял, срок вышел и у клиента, и у нас, и таймер обогнал бы отказ, который клиент готов сказать. */
  for (let left = withinMs; left > 0 && outcome === undefined; left -= TICK_MS) {
    outcome = await Promise.race([said, delay(TICK_MS, undefined)])
  }
  /* С `true`: клиент, который не закрыл соединение, держал бы и его, и сервер. */
  await server.stop(true)
  return { outcome, requests }
}
