import { afterAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { EventEmitter } from 'node:events'

import { SQL } from 'bun'

import { attachBusLogging, createStartFailureReporter } from '../../src/jobs/logging.ts'
import { captureLogs } from './logs.ts'

/* When the database goes down, pg-boss emits an error on every polling pass, and an `error` record is an issue
   in Sentry. Time is faked. */

const logs = captureLogs()

const START = Date.parse('2026-01-15T12:00:00Z')
const at = (ms: number): unknown => setSystemTime(new Date(START + ms))

beforeEach(() => {
  logs.clear()
  at(0)
})
afterAll(() => setSystemTime())

function busWithLogging(): EventEmitter {
  const boss = new EventEmitter()
  attachBusLogging(boss)
  return boss
}

describe('события шины', () => {
  it('одинаковая ошибка пишется раз в пять минут, следующая запись говорит, сколько таких проглочено', () => {
    const boss = busWithLogging()

    for (let second = 0; second < 300; second += 30) {
      at(second * 1_000)
      boss.emit('error', new Error('relation "pgboss.queue" does not exist'))
    }
    at(300_000)
    boss.emit('error', new Error('relation "pgboss.queue" does not exist'))
    boss.emit('error', new Error('permission denied'))

    expect(logs.of('error')).toEqual([
      { message: 'pg-boss: ошибка', error: 'relation "pgboss.queue" does not exist', suppressed: 0 },
      { message: 'pg-boss: ошибка', error: 'relation "pgboss.queue" does not exist', suppressed: 9 },
      { message: 'pg-boss: ошибка', error: 'permission denied', suppressed: 0 },
    ])
  })

  /* A planned switchover of the pooler or the primary takes seconds. */
  it('обрыв соединения первую минуту — строка info, а затянувшийся становится error', () => {
    const boss = busWithLogging()

    for (const ms of [0, 20_000, 59_999]) {
      at(ms)
      boss.emit('error', new Error('Connection closed'))
    }
    expect(logs.of('error')).toEqual([])
    expect(logs.of('info')).toHaveLength(1)

    at(60_000)
    boss.emit('error', new Error('Connection closed'))

    expect(logs.of('error')).toEqual([{ message: 'pg-boss: ошибка', error: 'Connection closed', suppressed: 0 }])
  })

  it('минута без обрывов кончает эпизод: следующий снова тих; другие ошибки эпизод не продлевают', () => {
    const boss = busWithLogging()

    boss.emit('error', new Error('Connection closed'))
    at(40_000)
    boss.emit('error', new Error('permission denied'))
    at(70_000)
    boss.emit('error', new Error('server shutting down'))

    expect(logs.of('error').map(({ error }) => error)).toEqual(['permission denied'])
    expect(logs.of('info').map(({ error }) => error)).toEqual(['Connection closed', 'server shutting down'])
  })

  it('сбой воркера приходит простым объектом, а не Error; нечитаемое значение обработчик не роняет', () => {
    const boss = busWithLogging()

    boss.emit('error', { message: 'deadlock detected (Queue: a, Worker: b)', queue: 'a' })
    boss.emit('error', Object.create(null))

    expect(logs.of('error').map(({ error }) => error)).toEqual([
      'deadlock detected (Queue: a, Worker: b)',
      '[object Object]',
    ])
  })

  it('a value Postgres quotes in its refusal is not told', () => {
    const boss = busWithLogging()

    boss.emit('error', { message: 'value "375290000001" is out of range for type integer', code: '22003' })

    expect(logs.of('error').map(({ error }) => error)).toEqual(['value "[Filtered]" is out of range for type integer'])
  })

  it('длинный текст режется, но различаются ошибки по полному', () => {
    const boss = busWithLogging()

    boss.emit('error', new Error(`${'x'.repeat(600)} первая`))
    boss.emit('error', new Error(`${'x'.repeat(600)} вторая`))

    expect(logs.of('error').map(({ error }) => String(error).length)).toEqual([500, 500])
  })

  it('предупреждение — наблюдение, а не сбой: info', () => {
    const boss = busWithLogging()

    boss.emit('warning', { message: 'queue backlog', data: { size: 5_000 } })

    expect(logs.of('info')).toEqual([
      { message: 'pg-boss: предупреждение', warning: 'queue backlog', data: { size: 5_000 }, suppressed: 0 },
    ])
    expect(logs.of('error')).toEqual([])
  })
})

it('отчёт о старте: обрыв тих первые две минуты, поломка другого рода громкая сразу, но не чаще раза в десять минут', () => {
  const report = createStartFailureReporter('шина не стартовала')
  const fail = (ms: number, text: string): void => {
    at(ms)
    report(new Error(text), 1, 5_000)
  }

  fail(0, 'Connection closed')
  fail(30_000, 'password authentication failed')
  fail(59_000, 'password authentication failed')
  expect(logs.of('info')).toEqual([
    { message: 'шина не стартовала, повтор', attempt: 1, retryInMs: 5_000, error: 'Connection closed' },
  ])
  expect(logs.of('error').map(({ error }) => error)).toEqual(['password authentication failed'])

  fail(119_500, 'Connection closed')
  fail(120_000, 'Connection closed')
  fail(630_000, 'password authentication failed')

  expect(logs.of('error').map(({ error }) => error)).toEqual([
    'password authentication failed',
    'Connection closed',
    'password authentication failed',
  ])
})

/* A planned switchover leaves commits hanging, and a starting pod meets the lock limit of pg-boss. */
it('report of a start: a lock timeout is quiet for two minutes, then loud, however far apart the attempts are', async () => {
  const sql = new SQL(process.env.POSTGRES_URL!, { max: 2, prepare: false })
  const key = 4_815_162
  const error: unknown = await sql.begin(async (holder) => {
    await holder`select pg_advisory_xact_lock(${key})`
    return sql
      .begin(async (waiter) => {
        await waiter`set local lock_timeout = 50`
        await waiter`select pg_advisory_xact_lock(${key})`
      })
      .catch((reason: unknown) => reason)
  })
  await sql.close()

  const report = createStartFailureReporter('шина не стартовала')
  const failedAt = (ms: number, attempt: number): void => {
    at(ms)
    report(error, attempt, 5_000)
  }

  /* From the start of the process to its first failure a minute has passed already: it does not count. */
  failedAt(60_000, 1)
  failedAt(125_000, 2)
  expect(logs.of('error')).toEqual([])
  expect(logs.of('info').map(({ attempt, error: text }) => [attempt, text])).toEqual([
    [1, 'canceling statement due to lock timeout'],
    [2, 'canceling statement due to lock timeout'],
  ])

  failedAt(190_000, 3)
  expect(logs.of('error').map(({ attempt }) => attempt)).toEqual([3])

  /* A running bus has no such patience: there it is a finding. */
  logs.clear()
  busWithLogging().emit('error', error)
  expect(logs.of('error')).toHaveLength(1)
})
