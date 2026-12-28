import { afterAll, beforeEach, describe, expect, mock, setSystemTime, test } from 'bun:test'

import { captureConsoleIntegration } from '@sentry/bun'
import { DrizzleQueryError } from 'drizzle-orm/errors'

import { authenticate, defineSessionPlugin, readSession, type SessionReader } from '../../src/access/server/index.ts'
import { startSdk } from '../sentry/helpers/sdk.ts'

/* What Sentry will see when the session cannot be read: the failure arrives on every request,
   and without noise suppression each one would become an event. */

const START = Date.UTC(2030, 0, 1)
const sentry = startSdk({ integrations: [captureConsoleIntegration({ levels: ['warn', 'error'] })] })
afterAll(async () => {
  setSystemTime()
  await sentry.stop()
})

const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6432'), { code: 'ECONNREFUSED' })
const outage = new DrizzleQueryError('select * from "sessions" where "token" = $1', ['TOKEN-SECRET'], refused)
/* The database is there and refuses: such a thing does not pass by itself. */
const lasting = new DrizzleQueryError(
  'select * from "sessions" where "token" = $1',
  ['TOKEN-SECRET'],
  Object.assign(new Error('permission denied for table sessions'), { code: '42501' }),
)
const bug = new TypeError("undefined is not an object (evaluating 'row.id')")

function register(cause: unknown, options: Partial<SessionReader> = {}): void {
  /* A new registration also starts the minute count over. */
  defineSessionPlugin({ read: mock().mockRejectedValue(cause), ...options })()
}

const request = (path: string) =>
  authenticate({
    req: new Request(`http://app.example.com${path}`),
    url: new URL(`http://app.example.com${path}`),
    res: { headers: new Headers() },
    context: {},
  }).catch(() => {})

beforeEach(() => {
  setSystemTime(START)
})

describe('журнал пакета', () => {
  test('a break younger than a minute is not an event: a rollout of the pooler passes by itself', async () => {
    register(outage)
    await request('/api/a')
    setSystemTime(START + 59_999)
    await request('/api/b')
    expect(await sentry.take()).toEqual([])
  })

  test('база лежит: одно предупреждение в минуту, со счётом пропущенных; запрос и его параметры в него не попадают', async () => {
    register(lasting)
    await Promise.all([request('/api/a?sig=QUERY-SECRET'), request('/api/b'), request('/api/c')])
    setSystemTime(START + 59_999)
    await request('/api/d')
    const first = await sentry.take()
    setSystemTime(START + 60_000)
    await request('/api/e')
    const second = await sentry.take()

    expect(first).toMatchObject([
      {
        message:
          '[session] сессию не прочитать: база не отвечает, защищённые ручки отдают 503: permission denied for table sessions',
        level: 'warning',
        extra: { args: [{ path: '/api/a', suppressed: 0 }] },
      },
    ])
    expect(second).toMatchObject([{ level: 'warning', extra: { args: [{ path: '/api/e', suppressed: 3 }] } }])
    expect(JSON.stringify([first, second])).not.toMatch(/SECRET|select \*/u)
  })

  test('a break that lasts is an event from its second minute, with everything that was silent before', async () => {
    register(outage)
    for (const ms of [0, 20_000, 40_000, 60_000]) {
      setSystemTime(START + ms)
      await request('/api/a')
    }
    expect(await sentry.take()).toMatchObject([{ level: 'warning', extra: { args: [{ suppressed: 2 }] } }])
  })

  test('ошибка в коде чтения — error со стеком самой ошибки', async () => {
    register(bug)
    await request('/api/a')

    expect(await sentry.take()).toMatchObject([
      { level: 'error', exception: { values: [{ type: 'TypeError', value: bug.message }] } },
    ])
  })
})

const withCause = (cause: unknown): Error => new Error('обёртка', { cause })

test.each([
  ['запрос drizzle', outage, true, true],
  ['отказ Better Auth с причиной', Object.assign(withCause(outage), { statusCode: 500 }), true, true],
  ['ошибка сервера базы', Object.assign(new Error('x'), { name: 'PostgresError' }), true, false],
  ['код SQLSTATE', withCause(Object.assign(new Error('x'), { code: '57P01' })), true, true],
  ['DNS', Object.assign(new Error('x'), { code: 'ENOTFOUND' }), true, true],
  ['соединение postgres.js', Object.assign(new Error('x'), { code: 'CONNECT_TIMEOUT' }), true, true],
  ['Bun.SQL', Object.assign(new Error('x'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' }), true, true],
  ['ошибка в коде', bug, false, false],
  ['чужой код', Object.assign(new Error('x'), { code: 'ERR_INVALID_URL' }), false, false],
  ['не ошибка', 'текст', false, false],
])('свой журнал вместо пакетного: %s', async (_name, cause, database, isPassing) => {
  const onReadFailure = mock()
  register(cause, { onReadFailure })
  await request('/api/a?sig=1')
  await request('/api/b')

  expect(onReadFailure.mock.calls).toEqual([[{ path: '/api/a', cause, suppressed: 0, database, isPassing }]])
  expect(await sentry.take()).toEqual([])
})

test('readSession: сбой — состояние с причиной, а не исключение и не «гость»', async () => {
  const onReadFailure = mock()
  register(outage, { onReadFailure })

  expect(await readSession(new Headers())).toEqual({ status: 'unavailable', cause: outage })
  expect(onReadFailure.mock.calls).toMatchObject([[{ path: undefined, database: true }]])
})

describe('a connection closed under the query', () => {
  const guest = { headers: new Headers(), response: null }

  test('is read once more, and nobody hears of it', async () => {
    const read = mock().mockRejectedValueOnce(outage).mockResolvedValue(guest)
    const onReadFailure = mock()
    defineSessionPlugin({ read, onReadFailure })()

    expect(await readSession(new Headers())).toEqual({ status: 'guest' })
    expect(read).toHaveBeenCalledTimes(2)
    expect(onReadFailure).not.toHaveBeenCalled()
  })

  test.each([
    ['closed again', outage, 0, 2],
    ['the database refuses', lasting, 0, 1],
    ['a mistake in the code', bug, 0, 1],
    ['the wait for it was long already', outage, 1_050, 1],
  ])('%s: unavailable', async (_name, cause, waitMs, times) => {
    const read = mock(async () => {
      await Bun.sleep(waitMs)
      throw cause
    })
    defineSessionPlugin({ read, onReadFailure: () => undefined })()

    expect(await readSession(new Headers())).toEqual({ status: 'unavailable', cause })
    expect(read).toHaveBeenCalledTimes(times)
  })
})
