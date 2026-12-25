import { createServer, type Socket } from 'node:net'

/* HTTP over a bare socket: a ready-made server cannot simulate drops before the headers and mid-body. Each connection serves one request,
   so that the browser does not resend it on its own over an already open one. */

export interface Reply {
  status?: number
  type?: string
  body: string
}

export interface FaultServer {
  url: string
  /** How many requests have arrived at the path. */
  hits: (path: string) => number
  stop: () => Promise<void>
}

const head = (status: number, type: string, length: number) =>
  [
    `HTTP/1.1 ${status} Status`,
    `content-type: ${type}`,
    `content-length: ${length}`,
    'cache-control: no-store',
    'connection: close',
    '',
    '',
  ].join('\r\n')

/**
 * Built-in paths:
 * - `/drop` — the connection is closed without a response;
 * - `/hang` — no response;
 * - `/cut` — 200, and the connection is closed mid-body (chunked without the last chunk:
 *   with `content-length` WebKit would silently return the fragment);
 * - `/stall` — 200, the start of the body and then silence.
 * The rest are taken from `pages`.
 */
export async function startFaultServer(pages: Record<string, Reply>): Promise<FaultServer> {
  const hits = new Map<string, number>()
  const sockets = new Set<Socket>()

  const answer = (socket: Socket, path: string) => {
    hits.set(path, (hits.get(path) ?? 0) + 1)
    if (path === '/drop') socket.destroy()
    else if (path === '/cut') {
      socket.end(
        'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\na\r\n{"items":[\r\n',
      )
    } else if (path === '/stall') socket.write(`${head(200, 'application/json', 1000)}{"items":[`)
    else if (path !== '/hang') {
      const { status = 200, type = 'application/json', body } = pages[path] ?? { status: 404, body: '{}' }
      socket.end(`${head(status, type, Buffer.byteLength(body))}${body}`)
    }
  }

  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    let received = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, Buffer.from(chunk)])
      const end = received.indexOf('\r\n\r\n')
      if (end === -1) return
      const headers = received.subarray(0, end).toString()
      const length = Number(/^content-length: (?<length>\d+)/imu.exec(headers)?.groups?.length ?? 0)
      /* The browser would treat a response sent before the end of the request body as a drop. */
      if (received.length < end + 4 + length) return
      socket.removeAllListeners('data')
      answer(socket, new URL(headers.split(' ')[1]!, 'http://localhost').pathname)
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (typeof address !== 'object' || !address) throw new Error('сервер не слушает порт')
  return {
    url: `http://127.0.0.1:${address.port}`,
    hits: (path) => hits.get(path) ?? 0,
    async stop() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
