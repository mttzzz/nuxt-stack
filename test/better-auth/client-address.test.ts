import { describe, expect, test } from 'bun:test'

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { getIP } from 'better-auth/api'

import { clientAddressOptions } from '../../src/better-auth/index.ts'

/* The real getIP() and Better Auth limiter: the test writes both the client's forgeries and the last element,
   which the gateway appends. The addresses are from documentation ranges. With NODE_ENV=test, getIP()
   replaces an unknown address with 127.0.0.1, so such cases are checked in one direction only: the forgery
   did not become the address. */

const REAL = '198.51.100.9'
const FORGED = '203.0.113.9'
const FORGEABLE_HEADERS = ['x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip']

const options = { advanced: { ipAddress: clientAddressOptions } }
const addressOf = (headers: Record<string, string>): string | null => getIP(new Headers(headers), options)

describe('адрес клиента за шлюзом', () => {
  test.each([
    ['единственный элемент дописал шлюз', REAL],
    ['клиент дописал свои слева', `${FORGED}, 203.0.113.10,${REAL}`],
    ['клиент назвался loopback', `127.0.0.1,${REAL}`],
    ['последним стоит хоп самого пода', `${REAL}, 127.0.0.1`],
  ])('%s', (_name, forwarded) => {
    expect(addressOf({ 'x-forwarded-for': forwarded })).toBe(REAL)
  })

  test('запрос из частной сети — тоже клиент: подделка слева его не заменяет', () => {
    expect(addressOf({ 'x-forwarded-for': `${FORGED}, 10.0.0.7` })).toBe('10.0.0.7')
  })

  test('другие заголовки с адресом ничего не меняют и без X-Forwarded-For адресом не становятся', () => {
    for (const name of FORGEABLE_HEADERS) {
      expect(addressOf({ [name]: FORGED, 'x-forwarded-for': REAL })).toBe(REAL)
      expect(addressOf({ [name]: FORGED })).not.toBe(FORGED)
    }
  })
})

/* Better Auth with three requests per window; windows are kept in memory. */
function limited(): (headers: Record<string, string>) => Promise<number> {
  const counts = new Map<string, number>()
  const auth = betterAuth({
    baseURL: 'https://example.com',
    secret: 'unit-test-secret-unit-test-secret',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    logger: { disabled: true },
    rateLimit: {
      enabled: true,
      customRules: { '/get-session': { window: 60, max: 3 } },
      customStorage: {
        consume(key, rule) {
          const count = (counts.get(key) ?? 0) + 1
          counts.set(key, count)
          return Promise.resolve(
            count <= rule.max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: rule.window },
          )
        },
      },
    },
    ...options,
  })
  return async (headers) =>
    (await auth.handler(new Request('https://example.com/api/auth/get-session', { headers }))).status
}

describe('окно лимита входа', () => {
  test('новая подделка на каждом запросе нового окна не даёт, а соседу чужое окно не мешает', async () => {
    const request = limited()

    const statuses = await Promise.all(
      [1, 2, 3, 4].map((attempt) =>
        request({
          'x-real-ip': `192.0.2.${String(attempt)}`,
          'x-forwarded-for': `203.0.113.${String(attempt)}, ${REAL}`,
        }),
      ),
    )

    expect(statuses.toSorted((a, b) => a - b)).toEqual([200, 200, 200, 429])
    expect(await request({ 'x-real-ip': REAL, 'x-forwarded-for': `${REAL}, 198.51.100.10` })).toBe(200)
  })
})
