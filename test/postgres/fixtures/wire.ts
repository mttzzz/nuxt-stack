/* A repeater in front of the server that counts round trips: one is a word of the client after a word of the server. */

export interface Wire {
  /** The same database through the repeater. */
  url: string
  /** How many trips there were since the last call. */
  trips: () => number
  stop: () => void
}

interface Side {
  other: Promise<Bun.Socket<Side>>
  isClient: boolean
  /** Whose word was the last one on this connection. */
  last: { isClient: boolean }
  rest: Promise<void>
}

async function send(to: Bun.Socket<Side>, bytes: Uint8Array): Promise<void> {
  const sent = Math.max(to.write(bytes), 0)
  if (sent === bytes.length) return
  await Bun.sleep(1)
  await send(to, bytes.subarray(sent))
}

export function openWire(database: string): Wire {
  let trips = 0
  const behind = new URL(database)
  const handlers: Bun.SocketHandler<Side> = {
    data(socket, chunk) {
      const { data } = socket
      if (data.isClient && !data.last.isClient) trips += 1
      data.last.isClient = data.isClient
      const bytes = Uint8Array.from(chunk)
      data.rest = data.rest.then(async () => send(await data.other, bytes))
    },
    close: ({ data }) => void data.other.then((other) => other.end()),
    error: ({ data }) => void data.other.then((other) => other.end()),
  }
  const server = Bun.listen<Side>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      ...handlers,
      open(client) {
        const last = { isClient: false }
        const rest = Promise.resolve()
        const other = Bun.connect<Side>({
          hostname: behind.hostname,
          port: Number(behind.port || '5432'),
          data: { other: Promise.resolve(client), isClient: false, last, rest },
          socket: handlers,
        })
        client.data = { other, isClient: true, last, rest }
      },
    },
  })
  const url = new URL(database)
  url.hostname = '127.0.0.1'
  url.port = String(server.port)
  return {
    url: url.href,
    trips: () => {
      const counted = trips
      trips = 0
      return counted
    },
    stop: () => server.stop(true),
  }
}
