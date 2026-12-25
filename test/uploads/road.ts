/* Дорога от браузера до хранилища. Chromium приходит на этот прокси, а думает, что на хранилище: хост в запросе прежний, и подпись сходится. */

import { connect, createServer, type Socket } from 'node:net'

export type RoadState =
  | 'open'
  /** Соединение принято, а ответа нет: так молчит хост, до которого не пускает сеть. */
  | 'silent'
  /** Ответы без заголовков CORS, как у бакета, где их не настроили. */
  | 'no-cors'
  /** The file leaves, and the answer to it cannot be read: CORS headers are gone from the answers to PUT only. */
  | 'unread'
  /** Около 4 МБ в секунду. */
  | 'slow'

const SLOW_BYTES_PER_MS = (4 * 1024 * 1024) / 1000

export interface Road {
  port: number
  /** Сколько раз браузер спросил разрешения на прямую загрузку. */
  preflights: () => number
  /** Меняет дорогу; прежние соединения рвутся. */
  become: (state: RoadState) => void
  stop: () => Promise<void>
}

/** `target` — `хост:порт` хранилища. */
export async function openRoad(target: string): Promise<Road> {
  const [host = '', port = '80'] = target.split(':')
  const sockets = new Set<Socket>()
  let state: RoadState = 'open'
  let preflights = 0
  const server = createServer((client) => {
    sockets.add(client)
    client.on('error', () => undefined)
    client.on('close', () => sockets.delete(client))
    /* Whose answer comes next: a connection carries one request at a time. */
    let method = ''
    client.on('data', (chunk) => {
      method = /^(?:OPTIONS|PUT) /u.exec(String(chunk.slice(0, 8)))?.[0] ?? method
      if (String(chunk.slice(0, 8)) === 'OPTIONS ') preflights += 1
    })
    if (state === 'silent') return
    const upstream = connect({ host, port: Number(port) })
    upstream.on('error', () => client.destroy())
    upstream.on('close', () => client.destroy())
    client.on('close', () => upstream.destroy())
    client.on('data', (chunk) => {
      upstream.write(chunk)
      if (state !== 'slow') return
      client.pause()
      setTimeout(() => client.resume(), chunk.length / SLOW_BYTES_PER_MS)
    })
    upstream.on('data', (chunk) => {
      const isHidden = state === 'no-cors' || (state === 'unread' && method === 'PUT ')
      const text = chunk.toString('latin1')
      client.write(isHidden ? Buffer.from(text.replaceAll(/access-control-/giu, 'x-'), 'latin1') : chunk)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('прокси не получил порт')
  const cut = () => {
    for (const socket of sockets) socket.destroy()
  }
  return {
    port: address.port,
    preflights: () => preflights,
    become(next) {
      state = next
      preflights = 0
      cut()
    },
    async stop() {
      cut()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
