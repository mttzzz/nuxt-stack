/* A real Bun server with the crossws adapter, as in the build, and clients for it: shared by the server-side tests. */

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

/** Closes the clients and servers of everything the test opened. */
export async function closeSockets(): Promise<void> {
  for (const socket of sockets.splice(0)) socket.close()
  await Promise.all(servers.splice(0).map((server) => server.stop(true)))
}

/* Waits for real socket I/O, so the clock here is real (`Date`: tests replace `performance.now`). */
export async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('условие не наступило за 4 с')
    const { promise, resolve } = Promise.withResolvers<void>()
    setImmediate(resolve)
    await promise
  }
}

/** A client with the cookie `user=<user>`: the fake session reader identifies the person by it. */
export function connectSocket(
  port: number,
  user: string,
  options: { session?: string; headers?: Record<string, string> } = {},
) {
  const { session = 's1', headers = {} } = options
  /* Bun accepts headers as the second argument, but the lib.dom constructor only accepts subprotocols. */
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
