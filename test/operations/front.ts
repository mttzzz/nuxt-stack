/* Шлюз перед серверами: HTTP/2 по TLS, как на проде, дальше HTTP/1.1. Умеет оборвать соединения браузера, не дождавшись ответа. */

import { request } from 'node:http'
import { createSecureServer } from 'node:http2'
import type { Socket } from 'node:net'

export interface Arrived {
  path: string
  key: string | undefined
  /** Номер сервера, которому ушёл запрос. */
  to: number
  version: string
  /** Размер тела по заголовку и сколько его дошло к моменту ответа. */
  length: number
  receivedAtAnswer?: number
}

export interface Front {
  origin: string
  /** POST-запросы по порядку. */
  posts: Arrived[]
  /** Следующий POST: через 200 мс все соединения браузера рвутся. */
  dropNext: () => void
  stop: () => Promise<void>
}

/* Заголовки соединения в HTTP/2 запрещены. */
const HOP_BY_HOP: ReadonlySet<string> = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade'])

/** POST по очереди раздаются серверам `targets`, остальное — первому. */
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
      /* Ответ раньше конца тела: остаток дочитывается и выбрасывается, иначе HTTP/2 у Bun держит ответ за непрочитанным
         телом. */
      if (!req.complete) {
        req.unpipe(upstream)
        req.resume()
      }
    })
    /* Сервер, ответивший раньше конца тела, вправе закрыть соединение: ответ при этом уже ушёл. */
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
