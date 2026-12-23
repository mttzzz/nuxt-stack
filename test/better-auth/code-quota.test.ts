import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { createAuthMiddleware } from 'better-auth/api'
import { emailOTP } from 'better-auth/plugins'
import { Redis } from 'ioredis'

import { type CodeQuotaOptions, createCodeQuota } from '../../src/better-auth/code-quota.ts'

/* Настоящий Better Auth: предел обязан дойти до человека отказом 429, а письмо — не уйти. */

const ORIGIN = 'https://app.example.com'

function start(options?: CodeQuotaOptions) {
  const letters: string[] = []
  const quota = createCodeQuota(options)
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-test',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    rateLimit: { enabled: false },
    logger: { disabled: true },
    hooks: { before: createAuthMiddleware((context) => quota(context)) },
    plugins: [
      emailOTP({
        async sendVerificationOTP({ email }) {
          letters.push(email)
        },
      }),
    ],
  })
  const ask = async (email: string, type = 'sign-in') => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/email-otp/send-verification-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email, type }),
      }),
    )
    return { status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json() }
  }
  const askTimes = async (times: number, email: string, type?: string): Promise<number[]> => {
    const statuses: number[] = []
    for (let index = 0; index < times; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- запросы по очереди
      statuses.push((await ask(email, type)).status)
    }
    return statuses
  }
  return { letters, ask, askTimes }
}

const redis = new Redis({
  host: process.env.HOSTSTACK_REDIS_HOST ?? '127.0.0.1',
  port: Number(process.env.HOSTSTACK_REDIS_PORT ?? 6379),
  lazyConnect: true,
})
const inRedis = (prefix = randomUUID()): CodeQuotaOptions['redis'] => ({ client: () => redis, prefix })

describe.each([
  ['в памяти', () => ({})],
  ['в Redis', () => ({ redis: inRedis()! })],
])('счётчик %s', (_name, storage) => {
  test('сверх часового предела — 429 со сроком и словами, письма нет; другой адрес не задет', async () => {
    const { letters, ask, askTimes } = start({ perHour: 2, ...storage() })
    expect(await askTimes(2, 'Anna@Example.com')).toEqual([200, 200])
    /* Регистр адреса — тот же ящик. */
    const { status, retryAfter, body } = await ask('anna@example.com')
    expect(status).toBe(429)
    expect(Number(retryAfter)).toBeGreaterThan(3590)
    expect(Number(retryAfter)).toBeLessThanOrEqual(3600)
    expect(body).toEqual({
      code: 'CODE_QUOTA_EXCEEDED',
      message: 'Слишком много запросов кода для этого адреса, попробуйте позже',
    })
    expect(letters).toHaveLength(2)
    expect((await ask('boris@example.com')).status).toBe(200)
  })

  test('суточный предел считает письма, а не отказы часового', async () => {
    const { ask, askTimes } = start({ perHour: 1, perDay: 2, ...storage() })
    expect(await askTimes(5, 'anna@example.com')).toEqual([200, 429, 429, 429, 429])
    const { retryAfter } = await ask('anna@example.com')
    expect(Number(retryAfter)).toBeLessThanOrEqual(3600)
  })

  test('запрос без письма вход не закрывает', async () => {
    const { askTimes } = start({ perHour: 1, ...storage() })
    await askTimes(5, 'anna@example.com', 'forget-password')
    expect(await askTimes(1, 'anna@example.com')).toEqual([200])
  })
})

describe('окна', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  test('час прошёл — можно снова; за сутки — не больше суточного', async () => {
    const { askTimes, ask } = start({ perHour: 1, perDay: 2 })
    const hour = 60 * 60 * 1000
    expect(await askTimes(2, 'anna@example.com')).toEqual([200, 429])
    jest.setSystemTime(Date.now() + hour)
    expect(await askTimes(1, 'anna@example.com')).toEqual([200])
    jest.setSystemTime(Date.now() + hour)
    const { status, retryAfter } = await ask('anna@example.com')
    expect(status).toBe(429)
    expect(Number(retryAfter)).toBe(22 * 60 * 60)
  })
})

test('Redis: в ключе нет адреса, у ключа есть срок, и счётчик общий для подов', async () => {
  const prefix = randomUUID()
  const pods = [start({ perHour: 2, redis: inRedis(prefix)! }), start({ perHour: 2, redis: inRedis(prefix)! })] as const
  await pods[0].ask('anna@example.com')
  await pods[1].ask('anna@example.com')
  expect((await pods[0].ask('anna@example.com')).status).toBe(429)
  const keys = await redis.keys(`${prefix}*`)
  expect(keys).toHaveLength(2)
  expect(keys.join()).not.toContain('anna')
  for (const ttl of await Promise.all(keys.map((key) => redis.ttl(key)))) expect(ttl).toBeGreaterThan(0)
})

test('Redis молчит — письмо уходит', async () => {
  const info = spyOn(console, 'info').mockImplementation(() => {})
  const broken = { incr: () => Promise.reject(new Error('нет связи')), expire: async () => 1, ttl: async () => 1 }
  const { askTimes, letters } = start({ perHour: 1, redis: { client: () => broken, prefix: 'x' } })
  expect(await askTimes(3, 'anna@example.com')).toEqual([200, 200, 200])
  expect(letters).toHaveLength(3)
  info.mockRestore()
})
