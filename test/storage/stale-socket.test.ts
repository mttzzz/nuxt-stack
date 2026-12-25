import { afterEach, expect, it } from 'bun:test'

import { createStorage, type Storage } from '../../src/storage/index.ts'
import { configOf } from './fake-s3.ts'

/* The server closed an idle keep-alive socket, and Bun's pool handed it to a request. Bun resends an idempotent request itself, and the
   storage has no retry of its own for this case; the test enforces this assumption. The storage's own retries play no part here: the pause
   would give them away. */

const listeners: { stop: (force?: boolean) => void }[] = []

afterEach(() => {
  for (const listener of listeners.splice(0)) listener.stop(true)
})

/* Answers the first request of each connection, and on the second one closes it without a response. `seen` is «connection:method». */
function closingServer(): { storage: Storage; seen: string[] } {
  const seen: string[] = []
  let connections = 0
  const listener = Bun.listen<{ id: number; served: number }>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        connections += 1
        socket.data = { id: connections, served: 0 }
      },
      data(socket, chunk) {
        const method = chunk.toString('latin1').split(' ', 1)[0] ?? ''
        seen.push(`${String(socket.data.id)}:${method}`)
        socket.data.served += 1
        if (socket.data.served > 1) socket.end()
        else socket.write('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n')
      },
    },
  })
  listeners.push(listener)
  const config = configOf(`127.0.0.1:${String(listener.port)}`)
  return { storage: createStorage(() => config, { acl: 'public-read' }), seen }
}

it.each<[string, (storage: Storage) => Promise<unknown>]>([
  ['HEAD', (storage) => storage.head('a')],
  ['PUT', (storage) => storage.put({ key: 'a', body: new Uint8Array([1]) })],
  ['DELETE', (storage) => storage.delete('a')],
])('%s на закрытом сервером соединении уходит заново, без паузы', async (method, operation) => {
  const { storage, seen } = closingServer()

  await operation(storage)
  const startedAt = performance.now()
  await operation(storage)

  expect(seen).toEqual([`1:${method}`, `1:${method}`, `2:${method}`])
  expect(performance.now() - startedAt).toBeLessThan(150)
})
