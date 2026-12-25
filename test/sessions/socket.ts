import { getWebSocketHooks } from 'crossws'
import bunAdapter from 'crossws/adapters/bun'
import { H3 } from 'nitro/h3'

import { registerReader } from '../../src/access/server/session.ts'
import { defineLiveSocket, type LiveSocket, type LiveSocketOptions } from '../../src/live/server.ts'
import type { Auth } from './auth.ts'

/* The package's real socket on a real Bun server, real Better Auth reads the session: this checks the
   recipes from the description. */

export interface Tab {
  opened: Promise<boolean>
  closed: Promise<number>
}

export interface SocketServer {
  live: LiveSocket<unknown>
  connect: (cookie: string) => Tab
  stop: () => Promise<void>
}

export function serveLive(auth: Auth, authorize: LiveSocketOptions<unknown>['authorize']): SocketServer {
  registerReader({ read: (headers) => auth.api.getSession({ headers, returnHeaders: true }) })
  const live = defineLiveSocket({ authorize })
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
  return {
    live,
    connect(cookie) {
      /* Bun accepts headers as the second argument, but the lib.dom constructor only accepts subprotocols. */
      const socket: WebSocket = Reflect.construct(WebSocket, [
        `ws://127.0.0.1:${String(server.port)}/api/ws`,
        { headers: { cookie } },
      ])
      const opened = Promise.withResolvers<boolean>()
      const closed = Promise.withResolvers<number>()
      socket.addEventListener('open', () => {
        opened.resolve(true)
      })
      socket.addEventListener('close', ({ code }) => {
        opened.resolve(false)
        closed.resolve(code)
      })
      return { opened: opened.promise, closed: closed.promise }
    },
    stop: () => server.stop(true),
  }
}
