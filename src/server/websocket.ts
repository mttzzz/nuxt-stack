import { getWebSocketHooks, type Hooks } from 'crossws'
import bunAdapter, { type BunAdapter } from 'crossws/adapters/bun'
import { serverFetch } from 'nitro/app'
import type { ServerRequest } from 'srvx'

import type { WebSocketOptions } from './types.ts'

/* Imported only when `websocket` is in the settings (`setup.ts`): a project without sockets may not have `crossws` installed. */

/* The adapter asks the application for the socket hooks: the upgrade goes through Nitro, and
   `defineWebSocketHandler` puts them on the response, and a copy on the request in case the response was
   rebuilt on the way. The logic is Nitro's `resolveWebsocketHooks`: it is internal and cannot be imported.
   If there are no hooks or the application refused, the client gets this response, not a silent socket
   that no hook sees. */
async function resolveHooks(request: Request): Promise<Partial<Hooks>> {
  const response: Response & { crossws?: Partial<Hooks> } = await serverFetch(request)
  const hooks = response.crossws ?? getWebSocketHooks(request)
  if (hooks !== undefined && (response.ok || response.status === 101 || response.status === 426)) return hooks
  return { upgrade: () => response }
}

export interface Sockets {
  readonly path: string
  /** Handlers and limits for `Bun.serve`. */
  readonly handler: BunAdapter['websocket']
  readonly upgrade: (request: ServerRequest) => Response | Promise<Response>
}

export function createSockets({
  path,
  maxFrameBytes,
  backpressureLimitBytes,
  idleTimeoutSeconds = 120,
}: WebSocketOptions): Sockets {
  const adapter = bunAdapter({ resolve: resolveHooks })
  return {
    path,
    /* Bun enforces the limits: by the time the `message` hook is called, the whole frame is already in memory. */
    handler: {
      ...adapter.websocket,
      maxPayloadLength: maxFrameBytes,
      backpressureLimit: backpressureLimitBytes,
      closeOnBackpressureLimit: true,
      idleTimeout: idleTimeoutSeconds,
    },
    upgrade(request) {
      if (new URL(request.url).pathname !== path) {
        return Response.json({ statusCode: 404, message: 'Not Found' }, { status: 404 })
      }
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this is Bun.Server itself, srvx types only a part of it */
      const server = request.runtime?.bun?.server as Parameters<BunAdapter['handleUpgrade']>[1]
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `undefined` here is a successful upgrade: it must reach Bun, but the srvx type lacks this outcome */
      return adapter.handleUpgrade(request, server) as Promise<Response>
    },
  }
}
