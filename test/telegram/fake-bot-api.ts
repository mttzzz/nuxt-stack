import { type Mock, spyOn } from 'bun:test'
import { Buffer } from 'node:buffer'

/* Поддельный Bot API на голом TCP: умеет то, чего не умеет `Bun.serve`, — закрыть соединение без ответа и посреди него.
   Модуль ходит на `https://api.telegram.org`, поэтому `redirectBotApi` переписывает только адрес, запрос остаётся настоящим. */

export interface BotRequest {
  /** Номер TCP-соединения с нуля жизни сервера. */
  connection: number
  /** Который это запрос на соединении. */
  served: number
  path: string
  headers: string
  body: unknown
}

export type BotReply =
  /** Ответ целиком. */
  | { status: number; body: string }
  /** Не отвечать вовсе. */
  | 'hang'
  /** Закрыть соединение без ответа. */
  | 'close'
  /** Отдать статус и начало тела, потом закрыть. */
  | 'cut'

export const json = (status: number, body: unknown): BotReply => ({ status, body: JSON.stringify(body) })

export const ok = (result: unknown = { message_id: 1 }): BotReply => json(200, { ok: true, result })

export interface FakeBotApi {
  origin: string
  requests: BotRequest[]
  /** Ждёт, пока запросов станет не меньше `count`. */
  received: (count: number) => Promise<void>
  stop: () => void
}

interface Connection {
  id: number
  served: number
  pending: Buffer
}

export function startBotApi(reply: (request: BotRequest) => BotReply | Promise<BotReply> = () => ok()): FakeBotApi {
  const requests: BotRequest[] = []
  const waiting: { count: number; resolve: () => void }[] = []
  let connections = 0

  const listener = Bun.listen<Connection>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        connections += 1
        socket.data = { id: connections, served: 0, pending: Buffer.alloc(0) }
      },
      async data(socket, chunk) {
        const state = socket.data
        state.pending = Buffer.concat([state.pending, chunk])
        const headerEnd = state.pending.indexOf('\r\n\r\n')
        if (headerEnd < 0) return
        const headers = state.pending.subarray(0, headerEnd).toString()
        const length = Number(/content-length: (?<length>\d+)/iu.exec(headers)?.groups?.length ?? 0)
        if (state.pending.length < headerEnd + 4 + length) return
        const text = state.pending.subarray(headerEnd + 4, headerEnd + 4 + length).toString()
        state.pending = state.pending.subarray(headerEnd + 4 + length)
        state.served += 1
        const request: BotRequest = {
          connection: state.id,
          served: state.served,
          path: headers.split(' ')[1] ?? '',
          headers,
          body: JSON.parse(text),
        }
        requests.push(request)
        for (const waiter of waiting) if (requests.length >= waiter.count) waiter.resolve()

        const answer = await reply(request)
        if (answer === 'hang') return
        if (answer === 'close') {
          socket.end()
          return
        }
        if (answer === 'cut') {
          socket.write('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"ok":')
          socket.end()
          return
        }
        socket.write(
          `HTTP/1.1 ${answer.status} X\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(answer.body)}\r\n\r\n${answer.body}`,
        )
      },
    },
  })

  return {
    origin: `http://127.0.0.1:${listener.port}`,
    requests,
    received(count) {
      const { promise, resolve } = Promise.withResolvers<void>()
      if (requests.length >= count) resolve()
      else waiting.push({ count, resolve })
      return promise
    },
    stop: () => listener.stop(true),
  }
}

/** Все запросы на `api.telegram.org` из этого процесса идут на `origin`. Возвращает шпиона: вызовы и `mockRestore`. */
export function redirectBotApi(origin: string): Mock<typeof fetch> {
  const real = globalThis.fetch
  const redirected = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    real(typeof input === 'string' ? input.replace('https://api.telegram.org', origin) : input, init)
  return spyOn(globalThis, 'fetch').mockImplementation(Object.assign(redirected, { preconnect: real.preconnect }))
}
