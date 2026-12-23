import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { createAuthMiddleware } from 'better-auth/api'
import { emailOTP } from 'better-auth/plugins'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { Redis } from 'ioredis'
import postgres from 'postgres'

import { type CodeQuotaOptions, createCodeQuota } from '../../src/better-auth/code-quota.ts'
import { codeQuotaSchema } from '../../src/better-auth/migrate.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'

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
const inRedis = (prefix = randomUUID()): NonNullable<CodeQuotaOptions['redis']> => ({ client: () => redis, prefix })

let database: TestDatabase
let db: PostgresJsDatabase
let secondPod: postgres.Sql
beforeAll(async () => {
  database = await openTestDatabase(92)
  await database.client`set client_min_messages = warning`
  db = drizzle({ client: database.client })
  secondPod = postgres(database.url, { max: 4, prepare: false, onnotice: () => {} })
})
beforeEach(async () => {
  await database.client`drop schema if exists nuxt_stack_auth cascade`
  await codeQuotaSchema().run(database.client, () => undefined)
})
afterAll(() => Promise.all([database.client.end(), secondPod.end(), redis.quit()]))

describe.each([
  ['в памяти', () => ({})],
  ['в Redis', () => ({ redis: inRedis() })],
  ['в Postgres', () => ({ db })],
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
  const pods = [start({ perHour: 2, redis: inRedis(prefix) }), start({ perHour: 2, redis: inRedis(prefix) })] as const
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

const rows = () => database.client<Array<{ key: string; count: number }>>`
  select key, count from nuxt_stack_auth.code_quotas order by key`

describe('счётчик в Postgres', () => {
  test('общий для подов, и одновременные запросы считаются все', async () => {
    const pods = [start({ perHour: 5, db }), start({ perHour: 5, db: drizzle({ client: secondPod }) })] as const
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, index) => pods[index % 2]!.ask('anna@example.com')),
    )
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(5)
    expect(JSON.stringify(await rows())).not.toContain('anna')
  })

  test('окно прошло — счёт заново, а чужие закрытые окна убраны', async () => {
    const { askTimes } = start({ perHour: 1, db })
    await askTimes(1, 'boris@example.com')
    expect(await askTimes(2, 'anna@example.com')).toEqual([200, 429])
    await database.client`update nuxt_stack_auth.code_quotas set expires_at = now() - interval '1 second'`
    expect(await askTimes(2, 'anna@example.com')).toEqual([200, 429])
    /* Два окна Анны; оба окна Бориса закрылись. */
    expect(await rows()).toHaveLength(2)
  })

  test('срок окна — от первого письма: новые запросы его не отодвигают', async () => {
    const { ask, askTimes } = start({ perHour: 1, db })
    await askTimes(1, 'anna@example.com')
    await database.client`update nuxt_stack_auth.code_quotas set expires_at = now() + interval '10 minutes'`
    await askTimes(3, 'anna@example.com')
    expect(Number((await ask('anna@example.com')).retryAfter)).toBeLessThanOrEqual(600)
  })

  test('шаг мигратора забыт — письмо уходит, а не молча: warn', async () => {
    await database.client`drop schema nuxt_stack_auth cascade`
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const { askTimes, letters } = start({ perHour: 1, db })
    expect(await askTimes(2, 'anna@example.com')).toEqual([200, 200])
    expect(letters).toHaveLength(2)
    expect(warn.mock.calls.flat().map(String).join(' ')).toContain('codeQuotaSchema')
    warn.mockRestore()
  })

  test('повторный шаг ничего не меняет; роли подов хватает строк, и ничего сверх', async () => {
    const [{ name } = { name: '' }] = await database.client<Array<{ name: string }>>`select current_database() as name`
    const role = `${name}_app`
    await database.client.unsafe(`drop owned by "${role}"`).catch(() => undefined)
    await database.client.unsafe(`drop role if exists "${role}"`)
    await database.client.unsafe(`create role "${role}"`)
    const app = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} })
    const lines: string[] = []
    try {
      await codeQuotaSchema({ appRole: role }).run(database.client, (line) => lines.push(line))
      expect(lines).toEqual(['схема актуальна'])
      await app.unsafe(`set role "${role}"`)
      const { askTimes } = start({ perHour: 1, db: drizzle({ client: app }) })
      expect(await askTimes(2, 'anna@example.com')).toEqual([200, 429])
      await expect(app`truncate nuxt_stack_auth.code_quotas`).rejects.toThrow('permission denied')
    } finally {
      await app.end()
      await database.client.unsafe(`drop owned by "${role}"`)
      await database.client.unsafe(`drop role "${role}"`)
    }
  })
})
