import { afterEach, beforeEach, describe, expect, jest, type Mock, spyOn, test } from 'bun:test'
import { once } from 'node:events'
import { connect, createServer, type Socket } from 'node:net'

import type { RedisOptions } from 'ioredis'

import { registerReader } from '../../src/access/server/session.ts'
import { createLiveBridge } from '../../src/live/redis.ts'
import { defineLiveSocket } from '../../src/live/server.ts'
import { closeRedisClients } from '../../src/redis/index.ts'
import { closeSockets, connectSocket, serveSockets, until } from './sockets.ts'

/* Two "pods" are two real socket servers with a bridge over the lane's Redis (`HOSTSTACK_REDIS_*`);
   a proxy in front of it makes the disconnects. */

const redis = {
  host: process.env.HOSTSTACK_REDIS_HOST ?? '127.0.0.1',
  port: Number(process.env.HOSTSTACK_REDIS_PORT ?? 6379),
}

registerReader({
  async read(headers) {
    const id = /user=(?<id>\w+)/u.exec(headers.get('cookie') ?? '')?.groups?.id
    return {
      headers: new Headers(),
      response: id === undefined ? null : { user: { id, permissions: [] }, session: { id, token: id } },
    }
  },
})

let topic: string
let info: Mock<typeof console.info>
let warn: Mock<typeof console.warn>
const proxies: { close: () => void }[] = []

beforeEach(() => {
  topic = `live-test:${crypto.randomUUID()}`
  info = spyOn(console, 'info').mockImplementation(() => {})
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  await closeSockets()
  await closeRedisClients(100)
  for (const proxy of proxies.splice(0)) proxy.close()
  jest.restoreAllMocks()
})

function sockets() {
  const live = defineLiveSocket({ authorize: ({ user }) => ({ channels: ['all', `user:${user.id}`] }) })
  return { live, port: serveSockets(live) }
}

/** A pod that already hears its neighbours: the first subscription closes sockets opened before it. */
async function pod(options: RedisOptions = redis) {
  const { live, port } = sockets()
  const early = connectSocket(port, 'early')
  await early.opened
  const bridge = createLiveBridge(live, { redis: options, topic })
  expect(await early.closed).toBe(4000)
  return { live, port, bridge }
}

async function joined(port: number, live: { size: () => number }, user: string) {
  const size = live.size()
  const client = connectSocket(port, user)
  await client.opened
  await until(() => live.size() === size + 1)
  return client
}

/* `warn` is an issue in Sentry, while a Redis master switch resolves by itself: the Redis client will report a long outage. */
function expectQuietLoss(): void {
  expect(info.mock.calls.filter(([, message]) => message === 'кадр не ушёл соседним подам')).toHaveLength(1)
  expect(warn).not.toHaveBeenCalled()
}

async function startProxy() {
  const links = new Set<{ isDead: boolean; sides: Socket[] }>()
  const state = { isSilent: false, isCut: false, accepted: 0, refused: 0, subscribeDelayMs: 0 }
  const server = createServer((socket) => {
    if (state.isCut) {
      state.refused += 1
      socket.destroy()
      return
    }
    state.accepted += 1
    const upstream = connect(redis)
    const link = { isDead: false, sides: [socket, upstream] }
    links.add(link)
    let delayMs = 0
    socket.on('data', (chunk) => {
      /* From the subscribe command on, this connection's replies are delayed. */
      if (chunk.includes('\r\nsubscribe\r\n')) delayMs = state.subscribeDelayMs
      if (!link.isDead) upstream.write(chunk)
    })
    upstream.on('data', (chunk) => {
      if (link.isDead || state.isSilent) return
      if (delayMs === 0) socket.write(chunk)
      else setTimeout(() => socket.write(chunk), delayMs)
    })
    for (const side of link.sides) {
      side.on('error', () => {})
      side.on('close', () => {
        links.delete(link)
        socket.destroy()
        upstream.destroy()
      })
    }
  }).listen(0)
  await once(server, 'listening')
  const bound = server.address()
  if (bound === null || typeof bound === 'string') throw new Error('прокси без порта')
  const destroyAll = (): void => {
    for (const { sides } of links) for (const side of sides) side.destroy()
  }
  proxies.push({
    close: () => {
      destroyAll()
      server.close()
    },
  })
  return {
    address: { host: '127.0.0.1', port: bound.port },
    state,
    /** Open connections die silently: not a byte and no FIN, and Redis considers them alive. New ones work. */
    mute: (): void => {
      for (const link of links) link.isDead = true
    },
    /** Redis is unavailable: connections are torn down and do not open. */
    cut: (isCut: boolean): void => {
      state.isCut = isCut
      if (isCut) destroyAll()
    },
  }
}

describe('мост между подами', () => {
  test('send и close доходят до сокетов всех подов, своих — по разу', async () => {
    const [first, second] = [await pod(), await pod()]
    const near = await joined(first.port, first.live, 'alice')
    const far = await joined(second.port, second.live, 'alice')
    const other = await joined(second.port, second.live, 'bob')

    await first.bridge.send('all', 'one')
    await first.bridge.send('user:alice', 'two')
    await until(() => far.frames.length === 2)
    /* Redis would have returned its own echo before this neighbour's frame. */
    await second.bridge.send('all', 'marker')
    await until(() => near.frames.includes('marker'))

    expect(near.frames).toEqual(['one', 'two', 'marker'])
    expect(far.frames).toEqual(['one', 'two', 'marker'])
    expect(other.frames).toEqual(['one', 'marker'])

    await first.bridge.close('user:alice', { code: 4401 })

    expect(await Promise.all([near.closed, far.closed])).toEqual([4401, 4401])
    expect(other.socket.readyState).toBe(WebSocket.OPEN)
  })

  test('разные номера баз одного Redis друг друга не слышат', async () => {
    const stranger = await pod()
    const [first, second] = [await pod({ ...redis, db: 1 }), await pod({ ...redis, db: 1 })]
    const client = await joined(second.port, second.live, 'alice')

    await stranger.bridge.send('all', 'foreign')
    await first.bridge.send('all', 'own')
    await until(() => client.frames.includes('own'))

    expect(client.frames).toEqual(['own'])
  })

  test('без Redis свои сокеты получают кадр и закрываются сразу, а вызов не бросает', async () => {
    const { live, port } = sockets()
    const bridge = createLiveBridge(live, {
      redis: { host: '127.0.0.1', port: 1, maxRetriesPerRequest: 1 },
      topic,
    })
    const client = await joined(port, live, 'alice')

    const sent = bridge.send('all', 'local')
    const closed = bridge.close('all', { code: 4401 })
    expect(live.size()).toBe(0)

    expect(await client.closed).toBe(4401)
    expect(client.frames).toEqual(['local'])
    await Promise.all([sent, closed])
    expectQuietLoss()
  })

  test('Redis молчал, когда под стартовал, — подписка всё равно состоится', async () => {
    const proxy = await startProxy()
    proxy.state.isSilent = true
    const { live, port } = sockets()
    createLiveBridge(live, { redis: { ...proxy.address, socketTimeout: 100, maxRetriesPerRequest: 1 }, topic })
    /* Several attempts by both clients: ioredis has already rejected everything that was waiting for a reply. */
    await until(() => proxy.state.accepted >= 8)
    const early = await joined(port, live, 'alice')

    proxy.state.isSilent = false

    expect(await early.closed).toBe(4000)
    const client = await joined(port, live, 'alice')
    const neighbour = await pod()
    await neighbour.bridge.send('all', 'heard')
    await until(() => client.frames.length === 1)
  })

  test('умершее молча соединение подписчика находит пинг раз в 30 с: сокеты переподключаются, кадры идут снова', async () => {
    const intervals = spyOn(globalThis, 'setInterval')
    const proxy = await startProxy()
    const first = await pod()
    const second = await pod({ ...proxy.address, socketTimeout: 200 })
    const client = await joined(second.port, second.live, 'alice')

    proxy.mute()
    await first.bridge.send('all', 'lost')
    const pings = intervals.mock.calls.filter(([, period]) => period === 30_000)
    expect(pings).toHaveLength(2)
    for (const [ping] of pings) (ping as () => void)()

    expect(await client.closed).toBe(4000)
    expect(client.frames).toEqual([])
    const again = await joined(second.port, second.live, 'alice')
    await first.bridge.send('all', 'found')
    await until(() => again.frames.length === 1)
    expect(again.frames).toEqual(['found'])
  })

  test('ответ на SUBSCRIBE позже срока команды проекта — сокеты всё равно проходят проверку заново', async () => {
    const proxy = await startProxy()
    proxy.state.subscribeDelayMs = 300
    const { live, port } = sockets()
    const early = await joined(port, live, 'alice')

    createLiveBridge(live, { redis: { ...proxy.address, commandTimeout: 100 }, topic })
    await until(() => live.size() === 0)

    expect(await early.closed).toBe(4000)
  })

  test('кадр, не ушедший соседям, после восстановления закрывает и их сокеты', async () => {
    const proxy = await startProxy()
    const first = await pod({ ...proxy.address, maxRetriesPerRequest: 0 })
    const second = await pod()
    const revoked = await joined(second.port, second.live, 'alice')

    proxy.cut(true)
    /* Both clients are already reconnecting: the command will be queued, and the next refusal will reject it. */
    await until(() => proxy.state.refused >= 2)
    await first.bridge.close('user:alice', { code: 4401 })
    expect(revoked.socket.readyState).toBe(WebSocket.OPEN)
    proxy.cut(false)

    expect(await revoked.closed).toBe(4000)
    expectQuietLoss()
  })
})
