import { connect, createServer, type Socket } from 'node:net'

/**
 * A TCP gate in front of Postgres. It can go silent without closing connections:
 * that is how a network that died without FIN and RST looks.
 */
export interface Gate {
  /** Database URL through the gate. */
  url: string
  /** How many connections the client holds open, including the ones gone mute. */
  connections: () => number
  /** How many of them work. */
  alive: () => number
  /** How many have been accepted over the whole time. */
  accepted: () => number
  /** Open connections go mute forever, new ones work. `answers`: queries still reach the database, but the replies no longer get back. */
  silence: (lost?: 'everything' | 'answers') => void
  /** Both open and new connections go mute. */
  blackout: () => void
  /** The network is back: new connections work; the server knows nothing about the hung ones and resets them. */
  lift: () => void
  /** The pooler restarts: open connections are cut, new ones are refused. */
  down: () => Promise<void>
  up: () => Promise<void>
  stop: () => Promise<void>
}

interface Pair {
  client: Socket
  upstream: Socket
  deaf: boolean
  mute: boolean
}

export async function openGate(target: string): Promise<Gate> {
  const { hostname, port } = new URL(target)
  const pairs = new Set<Pair>()
  let accepted = 0
  let dark = false

  const server = createServer((client) => {
    accepted += 1
    const upstream = connect({ host: hostname, port: Number(port || 5432) })
    const pair: Pair = { client, upstream, deaf: dark, mute: dark }
    pairs.add(pair)
    client.on('data', (chunk) => {
      if (!pair.deaf) upstream.write(chunk)
    })
    upstream.on('data', (chunk) => {
      if (!pair.mute) client.write(chunk)
    })
    const close = (): void => {
      pairs.delete(pair)
      client.destroy()
      upstream.destroy()
    }
    for (const socket of [client, upstream]) socket.on('error', close).on('close', close)
  })
  async function listen(on: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    server.listen(on, '127.0.0.1', resolve)
    await promise
  }
  async function shut(): Promise<void> {
    if (!server.listening) return
    const { promise, resolve } = Promise.withResolvers<void>()
    server.close(() => resolve())
    for (const { client, upstream } of pairs) {
      client.destroy()
      upstream.destroy()
    }
    await promise
  }
  await listen(0)

  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('ворота не получили порт')
  const url = new URL(target)
  url.hostname = '127.0.0.1'
  url.port = String(address.port)

  const silence: Gate['silence'] = (lost = 'everything') => {
    for (const pair of pairs) {
      pair.mute = true
      pair.deaf ||= lost === 'everything'
    }
  }
  return {
    url: url.href,
    connections: () => pairs.size,
    alive: () => [...pairs].filter(({ mute }) => !mute).length,
    accepted: () => accepted,
    silence,
    blackout() {
      dark = true
      silence()
    },
    lift() {
      dark = false
      for (const { client, deaf } of pairs) if (deaf) client.destroy()
    },
    down: shut,
    up: () => listen(address.port),
    stop: shut,
  }
}
