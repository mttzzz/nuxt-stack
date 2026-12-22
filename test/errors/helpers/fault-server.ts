import { createServer, type Socket } from 'node:net'

/* HTTP поверх голого сокета: обрывы до заголовков и посреди тела готовый сервер не изобразит. Каждое соединение — на один запрос,
   чтобы браузер не переотправил его сам по уже открытому. */

export interface Reply {
  status?: number
  type?: string
  body: string
}

export interface FaultServer {
  url: string
  /** Сколько запросов пришло на путь. */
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
 * Встроенные пути:
 * - `/drop` — соединение закрыто без ответа;
 * - `/hang` — ответа нет;
 * - `/cut` — 200, и соединение закрыто посреди тела (по частям без последней: при `content-length` WebKit молча отдал бы обрывок);
 * - `/stall` — 200, начало тела и тишина.
 * Остальные берутся из `pages`.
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
      /* Ответ раньше конца тела запроса браузер принял бы за обрыв. */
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
