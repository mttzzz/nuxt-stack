/* A gateway in front of the servers: HTTP/2 over TLS, as in production, then HTTP/1.1. Can cut the browser's
   connections without waiting for the response. */

import { request } from 'node:http'
import { createSecureServer } from 'node:http2'
import type { Socket } from 'node:net'

export interface Arrived {
  path: string
  key: string | undefined
  /** Number of the server the request went to. */
  to: number
  version: string
  /** Body size per the header and how much of it had arrived by the time of the response. */
  length: number
  receivedAtAnswer?: number
}

export interface Front {
  origin: string
  /** POST requests in order. */
  posts: Arrived[]
  /** The next POST: after 200 ms all browser connections are cut. */
  dropNext: () => void
  stop: () => Promise<void>
}

/* Connection headers are forbidden in HTTP/2. */
const HOP_BY_HOP: ReadonlySet<string> = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade'])

/** POSTs are distributed to the `targets` servers in turn, everything else goes to the first one. */
export async function startFront(targets: readonly string[], tls: { key: string; cert: string }): Promise<Front> {
  const sockets = new Set<Socket>()
  const posts: Arrived[] = []
  let drop = false
  const server = createSecureServer({ ...tls, allowHTTP1: true }, (req, res) => {
    let to = 0
    let arrived: Arrived | undefined
    let received = 0
    if (req.method === 'POST') {
      to = posts.length % targets.length
      const key = req.headers['idempotency-key']
      arrived = {
        path: req.url,
        key: typeof key === 'string' ? key : undefined,
        to,
        version: req.httpVersion,
        length: Number(req.headers['content-length']),
      }
      posts.push(arrived)
      req.on('data', (chunk: Buffer) => (received += chunk.length))
      if (drop) {
        drop = false
        setTimeout(() => {
          for (const socket of sockets) socket.destroy()
        }, 200)
      }
    }
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(':')))
    const upstream = request(new URL(req.url, targets[to]), { method: req.method, headers }, (answer) => {
      if (arrived) arrived.receivedAtAnswer = received
      const forwarded = Object.entries(answer.headers).filter(([name]) => !HOP_BY_HOP.has(name))
      res.writeHead(answer.statusCode ?? 502, Object.fromEntries(forwarded))
      answer.pipe(res)
      /* A response before the end of the body: the rest is read to the end and discarded, otherwise HTTP/2 in Bun
         holds the response back because of the unread body. */
      if (!req.complete) {
        req.unpipe(upstream)
        req.resume()
      }
    })
    /* A server that answered before the end of the body may close the connection: the response has
       already been sent by then. */
    upstream.on('error', () => {
      if (res.headersSent) return
      res.writeHead(502)
      res.end()
    })
    req.pipe(upstream)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('шлюз не слушает порт')
  return {
    origin: `https://localhost:${address.port}`,
    posts,
    dropNext: () => {
      drop = true
    },
    async stop() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
