/* A proxy in front of Postgres: COMMIT reaches the database, but the client never gets the response to it — the connection breaks. */

import { connect, createServer, type Socket } from 'node:net'

export interface CommitCut {
  /** The database address through the proxy. */
  url: string
  /** The next COMMIT will go through without a response. */
  arm: () => void
  stop: () => Promise<void>
}

export async function openCommitCut(target: string): Promise<CommitCut> {
  const { hostname, port } = new URL(target)
  const sockets = new Set<Socket>()
  let armed = false
  const server = createServer((client) => {
    const upstream = connect({ host: hostname, port: Number(port || 5432) })
    let cutting = false
    client.on('data', (chunk) => {
      if (armed && chunk.includes('commit')) {
        armed = false
        cutting = true
      }
      upstream.write(chunk)
    })
    upstream.on('data', (chunk) => {
      if (!cutting) {
        client.write(chunk)
        return
      }
      /* The database has answered, so COMMIT went through. */
      client.destroy()
      upstream.destroy()
    })
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on('error', () => undefined)
      socket.on('close', () => {
        sockets.delete(socket)
        client.destroy()
        upstream.destroy()
      })
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('прокси не получил порт')
  const url = new URL(target)
  url.hostname = '127.0.0.1'
  url.port = String(address.port)
  return {
    url: url.href,
    arm: () => {
      armed = true
    },
    async stop() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
