/* Настоящий Bun-сервер с адаптером crossws, как в сборке, и клиенты к нему — общие тестам серверной стороны. */

import { getWebSocketHooks } from 'crossws'
import bunAdapter from 'crossws/adapters/bun'
import { H3 } from 'nitro/h3'

import type { LiveSocket } from '../../src/live/server.ts'

const servers: { stop: (force: boolean) => Promise<void> }[] = []
const sockets: WebSocket[] = []

export function serveSockets(live: Pick<LiveSocket<never>, 'handler'>): number {
  const app = new H3().all('/**', live.handler)
  const adapter = bunAdapter({
    async resolve(request) {
      await app.fetch(request)
      return getWebSocketHooks(request)!
    },
  })
  const server = Bun.serve({
    port: 0,
    websocket: adapter.websocket,
    fetch: (request, bun) => adapter.handleUpgrade(request, bun),
  })
  servers.push(server)
  return server.port!
}

/** Закрывает клиентов и серверы всего, что открыл тест. */
export async function closeSockets(): Promise<void> {
  for (const socket of sockets.splice(0)) socket.close()
  await Promise.all(servers.splice(0).map((server) => server.stop(true)))
}

/* Ждёт настоящего ввода-вывода сокета, поэтому часы тут настоящие (`Date`: `performance.now` тесты подменяют). */
export async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('условие не наступило за 4 с')
    const { promise, resolve } = Promise.withResolvers<void>()
    setImmediate(resolve)
    // oxlint-disable-next-line no-await-in-loop -- ожидание события сервера
    await promise
  }
}

/** Клиент с cookie `user=<user>`: по ней поддельный читатель сессии узнаёт человека. */
export function connectSocket(
  port: number,
  user: string,
  options: { session?: string; headers?: Record<string, string> } = {},
) {
  const { session = 's1', headers = {} } = options
  /* Bun принимает заголовки вторым аргументом, а конструктор из lib.dom — только подпротоколы. */
  const socket: WebSocket = Reflect.construct(WebSocket, [
    `ws://127.0.0.1:${port}/api/ws?session=${session}`,
    { headers: { cookie: `user=${user}`, ...headers } },
  ])
  sockets.push(socket)
  const frames: string[] = []
  const opened = Promise.withResolvers<boolean>()
  const closed = Promise.withResolvers<number>()
  socket.addEventListener('open', () => {
    opened.resolve(true)
  })
  socket.addEventListener('message', ({ data }) => {
    frames.push(String(data))
  })
  socket.addEventListener('close', ({ code }) => {
    opened.resolve(false)
    closed.resolve(code)
  })
  return { socket, frames, opened: opened.promise, closed: closed.promise }
}
