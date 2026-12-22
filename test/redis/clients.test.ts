import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { EventEmitter, once } from 'node:events'

import { closeRedisClients, createRedisClient, watchRedisClient } from '../../src/redis/index.ts'

/* Клиенты настоящие, против Redis дорожки (`HOSTSTACK_REDIS_*`) и против порта, который никто не слушает. */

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
