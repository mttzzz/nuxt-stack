import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { DrizzleQueryError } from 'drizzle-orm'

import { createBetterAuthLogHandler } from '../../src/better-auth/index.ts'

type Line = [level: string, message: string, ...args: unknown[]]

/* A handler with a logger that records calls. The real logger's warn and error are Sentry events, info is not. */
function handler() {
  const lines: Line[] = []
  const write =
    (level: string) =>
    (message: string, ...args: unknown[]): void => {
      lines.push([level, message, ...args])
    }
  const logger = { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') }
  return { lines, log: createBetterAuthLogHandler({ logger, publicOrigin: 'https://app.example.com/' }) }
}

/* The handler's anchors are Better Auth's own texts: a change to them on a bump shows
   only on Better Auth itself. */
test('настоящий Better Auth: ошибкой остаётся один отказ собственному адресу', async () => {
  const scenario = Bun.spawn(['bun', join(import.meta.dirname, 'helpers', 'real-log.ts')], {
    env: { ...process.env, NODE_ENV: 'production' },
    stdout: 'pipe',
  })
  const lines: unknown = JSON.parse(await Bun.readableStreamToText(scenario.stdout))

  expect(lines).toEqual([
    ['info', expect.stringContaining('could not determine a client IP')],
    ['info', 'Invalid origin: https://evil.example'],
    ['error', 'Invalid origin: https://app.example.com'],
    ['info', 'сбой базы при чтении сессии: connect ECONNREFUSED 192.0.2.1:5432'],
    ['info', expect.stringMatching(/^отказ: Email and password is not enabled/u)],
    ['info', "отказ: Verification email isn't enabled."],
    ['info', expect.stringMatching(/^отказ: Reset password isn't enabled/u)],
    ['info', expect.stringMatching(/^отказ: Provider not found/u)],
    ['info', 'отказ: State not found'],
    ['info', 'отказ: Failed to parse state'],
    ['info', expect.stringMatching(/^отказ: Use the \/email-otp\/request-email-change endpoint/u)],
    ['info', 'отказ: Blocked cross-site navigation login attempt (CSRF protection)'],
    ['ответы', '400 400 400 404 302 302 400 403'],
  ])
})

describe('журнал Better Auth', () => {
  test('событие идёт своим уровнем, с исходными текстом и аргументами', () => {
    const { lines, log } = handler()
    const failure = new Error('boom')

    log('error', 'Failed to create user', failure)
    log('warn', 'slow query', { ms: 900 })
    log('info', 'session created')

    expect(lines).toEqual([
      ['error', 'Failed to create user', failure],
      ['warn', 'slow query', { ms: 900 }],
      ['info', 'session created'],
    ])
  })
})

describe('отказ по адресу запроса', () => {
  test.each([
    'Invalid origin: https://evil.example',
    'Invalid origin: http://app.example.com',
    'Invalid origin: https://app.example.com.evil.example',
    'Invalid origin: не адрес',
    'Invalid callbackURL: https://evil.example/page',
    'Invalid errorCallbackURL: //evil.example',
  ])('чужой адрес прислал клиент, отказ штатный: %s', (message) => {
    const { lines, log } = handler()

    log('error', message)

    expect(lines).toEqual([['info', message]])
  })

  test.each(['Invalid origin: https://app.example.com', 'Invalid callbackURL: https://app.example.com/page?x=1'])(
    'отказ собственному адресу — вход сломан у всех: %s',
    (message) => {
      const { lines, log } = handler()

      log('error', message)

      expect(lines).toEqual([['error', message]])
    },
  )

  test('длину строки в логе задаёт не клиент', () => {
    const { lines, log } = handler()

    log('error', `Invalid origin: https://${'x'.repeat(5_000)}.example`)

    expect(lines[0]?.[1].length).toBeLessThanOrEqual(200)
  })
})

test.each<[string, unknown]>([
  ['базы', new DrizzleQueryError('select … from "verification"', [], new Error('connect ECONNREFUSED'))],
  ['самого разбора', new TypeError('parsedData is undefined')],
])('разбор state сорвался из-за %s, а не негодного state, — ошибка с причиной', (_name, error) => {
  const { lines, log } = handler()

  log('error', 'Failed to parse state', error)

  expect(lines).toEqual([['error', 'Failed to parse state', error]])
})

describe('сбой базы при чтении сессии', () => {
  const refused = new DrizzleQueryError(
    'select "id" from "sessions" where "token" = $1',
    ['secret-token'],
    Object.assign(new Error('connect ECONNREFUSED 192.0.2.1:5432'), { code: 'ECONNREFUSED' }),
  )

  test('приходит на каждый запрос, поэтому — одна строка info с причиной, без запроса и его параметров', () => {
    const { lines, log } = handler()

    log('error', 'INTERNAL_SERVER_ERROR', refused)

    expect(lines).toEqual([['info', 'сбой базы при чтении сессии: connect ECONNREFUSED 192.0.2.1:5432']])
  })

  test('та же запись не от базы и сбой базы в другой ручке — ошибки', () => {
    const { lines, log } = handler()

    log('error', 'INTERNAL_SERVER_ERROR', new TypeError('x is undefined'))
    log('error', 'DrizzleQueryError', refused)

    expect(lines.map(([level]) => level)).toEqual(['error', 'error'])
  })
})
