/* The road from the browser to the storage. Chromium comes to this proxy believing it is the storage: the host of the request stays, and the
   signature matches. */

import { connect, createServer, type Socket } from 'node:net'

export type RoadState =
  | 'open'
  /** Accepted and never answered: a host the network does not let through stays silent like this. */
  | 'silent'
  /** Answers without CORS headers, as from a bucket where they are not set up. */
  | 'no-cors'
  /** The file leaves, and the answer to it cannot be read: CORS headers are gone from the answers to PUT only. */
  | 'unread'
  /** About 4 MB per second. */
  | 'slow'

const SLOW_BYTES_PER_MS = (4 * 1024 * 1024) / 1000

export interface Road {
  port: number
  /** How many times the browser asked for permission to upload directly. */
  preflights: () => number
  /** Changes the road; open connections are cut. */
  become: (state: RoadState) => void
  stop: () => Promise<void>
}

/** `target` is the storage's `host:port`. */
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
  if (address === null || typeof address === 'string') throw new Error('the proxy got no port')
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
