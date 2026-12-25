import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { EventEmitter, once } from 'node:events'
import { connect, createServer } from 'node:net'

import { closeRedisClients, createRedisClient, watchRedisClient } from '../../src/redis/index.ts'

/* The clients are real, against the lane's Redis (`HOSTSTACK_REDIS_*`) and against a port nobody listens on. */

const server = {
  host: process.env.HOSTSTACK_REDIS_HOST ?? '127.0.0.1',
  port: Number(process.env.HOSTSTACK_REDIS_PORT ?? 6379),
}
const nobody = { host: '127.0.0.1', port: 1, maxRetriesPerRequest: null }

let printed: { info: string[]; error: string[] }
let spies: { mockRestore: () => void }[] = []

beforeEach(() => {
  printed = { info: [], error: [] }
  spies = (['info', 'error'] as const).map((level) =>
    spyOn(console, level).mockImplementation((...args: unknown[]) => {
      printed[level].push(args.join(' '))
    }),
  )
})

afterEach(async () => {
  await closeRedisClients(100)
  for (const spy of spies) spy.mockRestore()
})

describe('клиенты Redis', () => {
  test('сервер недоступен: обрыв — одна строка info под именем клиента, console.error молчит', async () => {
    const client = createRedisClient('cache', nobody)
    const thirdAttempt = Promise.withResolvers<void>()
    let attempts = 0
    client.on('reconnecting', () => {
      attempts += 1
      if (attempts === 3) thirdAttempt.resolve()
    })
    await thirdAttempt.promise

    expect(printed.error).toEqual([])
    expect(printed.info).toHaveLength(1)
    expect(printed.info[0]).toStartWith('[cache] ')
    expect(printed.info[0]).toContain('ECONNREFUSED')
  })

  test('выключение закрывает всех: начатая команда дочитана, недоступный сервер не держит дольше срока', async () => {
    const alive = createRedisClient('alive', server)
    const lost = createRedisClient('lost', nobody)
    const pending = lost.ping().catch(() => 'оборвана')
    await once(alive, 'ready')
    const answer = alive.ping()

    const startedAt = performance.now()
    await closeRedisClients(300)

    expect(performance.now() - startedAt).toBeLessThan(1_500)
    expect(await answer).toBe('PONG')
    expect(await pending).toBe('оборвана')
    expect([alive.status, lost.status]).toEqual(['end', 'end'])
  })

  test('Redis умер молча: через срок соединение поднимается заново, тревоги нет; простаивающий подписчик живёт', async () => {
    let isSilent = false
    let connections = 0
    /* A proxy that can stop passing replies without closing connections. */
    const proxy = createServer((socket) => {
      connections += 1
      const upstream = connect(server)
      socket.pipe(upstream)
      upstream.on('data', (chunk) => {
        if (!isSilent) socket.write(chunk)
      })
      for (const side of [socket, upstream]) {
        side.on('error', () => {})
        side.on('close', () => {
          socket.destroy()
          upstream.destroy()
        })
      }
    }).listen(0)
    await once(proxy, 'listening')
    const bound = proxy.address()
    if (bound === null || typeof bound === 'string') throw new Error('прокси без порта')
    const address = { host: '127.0.0.1', port: bound.port }
    const client = createRedisClient('shared', address)
    const subscriber = createRedisClient('subscriber', address)
    await subscriber.subscribe('news')
    expect(await client.ping()).toBe('PONG')
    expect(connections).toBe(2)

    isSilent = true
    const stuck = client.ping()
    /* Not `once`: it would reject on the `error` event, and that event is expected here. */
    const closed = Promise.withResolvers<void>()
    client.on('close', () => closed.resolve())
    await closed.promise
    isSilent = false

    /* The command is not lost: ioredis repeats it on the new connection. */
    expect(await stuck).toBe('PONG')
    expect(connections).toBe(3)
    expect(subscriber.status).toBe('ready')
    expect(printed.error).toEqual([])
    await closeRedisClients(300)
    proxy.close()
  }, 20_000)

  test('Redis замолчал, и новые соединения молчат тоже: команда отвечает отказом, а не висит', async () => {
    let isSilent = false
    const proxy = createServer((socket) => {
      const upstream = connect(server)
      socket.pipe(upstream)
      upstream.on('data', (chunk) => {
        if (!isSilent) socket.write(chunk)
      })
      for (const side of [socket, upstream]) {
        side.on('error', () => {})
        side.on('close', () => {
          socket.destroy()
          upstream.destroy()
        })
      }
    }).listen(0)
    await once(proxy, 'listening')
    const bound = proxy.address()
    if (bound === null || typeof bound === 'string') throw new Error('прокси без порта')
    const client = createRedisClient('shared', { host: '127.0.0.1', port: bound.port })
    expect(await client.ping()).toBe('PONG')

    isSilent = true
    const outcome = client.ping().then(
      () => 'ответ',
      (error: Error) => error.message,
    )
    expect(await Promise.race([outcome, Bun.sleep(12_000).then(() => 'висит')])).toBe('Command timed out')
    client.disconnect()
    proxy.close()
  }, 20_000)

  test('подписчик сам решает, когда он восстановился: живой коннект без подписки — ещё обрыв', () => {
    const subscriber = Object.assign(new EventEmitter(), {
      status: 'end',
      quit: () => Promise.resolve(),
      disconnect: () => {},
    })
    const recovered = watchRedisClient('subscriber', subscriber, { recoverOnReady: false })

    subscriber.emit('reconnecting')
    subscriber.emit('ready')
    expect(printed.info).toHaveLength(1)

    recovered()
    expect(printed.info).toHaveLength(2)
    expect(printed.info[1]).toContain('восстановлено')
  })
})
