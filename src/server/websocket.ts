import { getWebSocketHooks, type Hooks } from 'crossws'
import bunAdapter, { type BunAdapter } from 'crossws/adapters/bun'
import { serverFetch } from 'nitro/app'
import type { ServerRequest } from 'srvx'

import type { WebSocketOptions } from './types.ts'

/* Импортируется только при `websocket` в настройках (`setup.ts`): у проекта без сокетов `crossws` может не стоять. */

/* Хуки сокета адаптер спрашивает у приложения: апгрейд проходит через Nitro, и `defineWebSocketHandler` кладёт их в ответ, а
   копию — на запрос, если ответ пересобрали по дороге. Логика — `resolveWebsocketHooks` Nitro: он внутренний, взять его нельзя.
   Хуков нет или приложение отказало — клиент получает этот ответ, а не молчаливый сокет, которого не видит ни один хук. */
async function resolveHooks(request: Request): Promise<Partial<Hooks>> {
  const response: Response & { crossws?: Partial<Hooks> } = await serverFetch(request)
  const hooks = response.crossws ?? getWebSocketHooks(request)
  if (hooks !== undefined && (response.ok || response.status === 101 || response.status === 426)) return hooks
  return { upgrade: () => response }
}

export interface Sockets {
  readonly path: string
  /** Обработчики и лимиты для `Bun.serve`. */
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
    /* Лимиты держит Bun: к вызову хука `message` кадр уже целиком в памяти. */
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
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- это сам Bun.Server, srvx описывает его урезанным типом */
      const server = request.runtime?.bun?.server as Parameters<BunAdapter['handleUpgrade']>[1]
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `undefined` здесь — удавшийся апгрейд: дойти до Bun обязан именно он, а тип srvx этого исхода не знает */
      return adapter.handleUpgrade(request, server) as Promise<Response>
    },
  }
}
