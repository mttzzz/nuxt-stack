/* `/connection/websocket` ON THE STAND'S OWN HOST. In the cluster the ingress leads it to Centrifugo; the stand has no ingress, so its
   server passes the frames on. In a build of the stand alone (`../setup.ts`), in place of the sockets of the entry. */

import type { Server, ServerWebSocket } from 'bun'

import type { Sockets } from '../../../server/websocket.ts'
import { RELAY_KEY } from '../gate.ts'

const PATH = '/connection/websocket'
/* Set by the package's tests: the messages reach the tab this much later, as on a busy machine. */
const LATE_MS = Number(process.env.NUXT_STACK_STAND_LATE_MS ?? 0)

interface Link {
  upstream: WebSocket
  /** What the tab has said before the other end was open. */
  early: string[]
}
type Socket = ServerWebSocket<{ link?: Link }>

/** `own`: the sockets of the project, which stay what they are. */
export function withRelay(own?: Sockets): Sockets {
  const theirs = own?.handler as Bun.WebSocketHandler<{ link?: Link }> | undefined
  const handler: Bun.WebSocketHandler<{ link?: Link }> = {
    ...theirs,
    open(socket: Socket) {
      const { link } = socket.data
      if (!link) return theirs?.open?.(socket)
      const { upstream, early } = link
      upstream.addEventListener('open', () => {
        for (const message of early.splice(0)) upstream.send(message)
      })
      const pass = (data: unknown): void => void socket.send(String(data))
      upstream.addEventListener('message', ({ data }) => {
        if (LATE_MS > 0) setTimeout(pass, LATE_MS, data)
        else pass(data)
      })
      /* 1006 cannot be said, only happen. */
      upstream.addEventListener('close', ({ code, reason }) => {
        const close = (): void => socket.close(code === 1006 ? 1012 : code, reason)
        /* After the messages, as it was sent. */
        if (LATE_MS > 0) setTimeout(close, LATE_MS)
        else close()
      })
      return undefined
    },
    message(socket: Socket, message) {
      const { link } = socket.data
      if (!link) return theirs?.message?.(socket, message)
      if (link.upstream.readyState === WebSocket.OPEN) link.upstream.send(message)
      else link.early.push(String(message))
      return undefined
    },
    close(socket: Socket, code, reason) {
      const { link } = socket.data
      if (!link) return theirs?.close?.(socket, code, reason)
      link.upstream.close()
      return undefined
    },
  }
  return {
    path: own === undefined ? PATH : `${own.path}, ${PATH}`,
    handler: handler as unknown as Sockets['handler'],
    upgrade(request) {
      const address = process.env[RELAY_KEY]
      if (new URL(request.url).pathname !== PATH || !address) {
        return own?.upgrade(request) ?? Response.json({ statusCode: 404, message: 'Not Found' }, { status: 404 })
      }
      const server = request.runtime?.bun?.server as Server<{ link?: Link }>
      const upstream = new WebSocket(`${address.replace('http', 'ws')}${PATH}`)
      if (server.upgrade(request, { data: { link: { upstream, early: [] } } })) {
        return undefined as unknown as Response
      }
      upstream.close()
      return new Response(null, { status: 400 })
    },
  }
}
