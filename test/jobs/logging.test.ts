import { afterAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { EventEmitter } from 'node:events'

import { attachBusLogging, createLogThrottle, createStartFailureReporter } from '../../src/jobs/logging.ts'
import { captureLogs } from './logs.ts'

/* При падении базы pg-boss шлёт ошибку на каждом проходе опроса, а запись `error` — это issue в Sentry. Время — подменное. */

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

  /* Плановое переключение пулера или мастера длится секунды. */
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

it('отчёт о старте: обрыв тих первую минуту, поломка другого рода громкая сразу, но не чаще раза в десять минут', () => {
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

  fail(59_500, 'Connection closed')
  fail(60_000, 'Connection closed')
  fail(630_000, 'password authentication failed')

  expect(logs.of('error').map(({ error }) => error)).toEqual([
    'password authentication failed',
    'Connection closed',
    'password authentication failed',
  ])
})

it('ограничитель помнит сотню последних текстов: переменные сообщения не раздувают память', () => {
  const throttle = createLogThrottle(1_000)

  for (let index = 0; index <= 100; index += 1) throttle(`текст ${String(index)}`)

  expect(throttle('текст 100')).toBeUndefined()
  expect(throttle('текст 1')).toBeUndefined()
  expect(throttle('текст 0')).toBe(0)
})
