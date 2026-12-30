import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { captureConsoleIntegration, captureException, consoleIntegration, linkedErrorsIntegration } from '@sentry/bun'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'

import { createPostgresClient, rootCauseMessage } from '../../src/postgres/index.ts'
import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { buildServerSentryOptions } from '../../src/sentry/runtime/utils/server-options.ts'
import { printableLine } from '../../src/sentry/runtime/utils/server-text.ts'
import {
  closeDrivers,
  drivers,
  HARD_VALUES,
  MARK,
  prepareDrivers,
  REFUSALS,
  refusalOf,
  repeated,
} from '../postgres/refusals.ts'
import { startSdk, titlesOf } from './helpers/sdk.ts'
import { BOT, BOT_URL, PRIVATE_TEXT } from './helpers/secrets.ts'

/* The spies are installed before init: the SDK wraps them, which shows what arguments the logger writes to the console with. */
const printed: unknown[][] = []
for (const method of ['debug', 'info', 'warn', 'error'] as const) {
  spyOn(console, method).mockImplementation((...args) => {
    printed.push([method, ...args])
  })
}

/* Capture of other code's console calls is on, as in production: a logger line must not produce a second event. */
const sdk = startSdk({
  ...buildServerSentryOptions({ extraIntegrations: [] }),
  integrations: [
    linkedErrorsIntegration(),
    consoleIntegration(),
    captureConsoleIntegration({ levels: ['warn', 'error'] }),
  ],
})
const logger = createLogger('jobs')

afterAll(() => sdk.stop())
beforeEach(async () => {
  await sdk.take()
  printed.length = 0
})

/** This is what a `fetch` connection failure looks like in Bun: the full request URL is in the `path` field. */
function failed() {
  return Object.assign(new TypeError('Unable to connect'), { code: 'ECONNREFUSED', path: BOT_URL })
}
function failWith(): never {
  throw new Error('геттер')
}
function failJob(id: number): void {
  logger.warn(`задача ${id}`)
}
function failMail(): void {
  logger.warn('задача 1')
}

describe('заголовок issue', () => {
  const uuid = '6f1c2a8e-3b7d-4c11-9a52-0e4f8d2b7c13'
  class Failure {
    message = 'из класса'
  }
  class Holder {
    error = 'поле экземпляра'
  }

  test.each<[string, unknown[], string]>([
    ['без аргументов', [], '[jobs] упало'],
    ['аргументы без причины', ['текст', 42, null, { attempt: 2 }], '[jobs] упало'],
    ['текст в поле error', [{ error: 'server shutting down', suppressed: 0 }], '[jobs] упало: server shutting down'],
    ['Error в поле error', [{ error: new Error('upstream 502') }], '[jobs] упало: upstream 502'],
    ['объект с message в поле error', [{ error: { message: 'нет места', code: 1 } }], '[jobs] упало: нет места'],
    ['экземпляр с message в поле error', [{ error: new Failure() }], '[jobs] упало: из класса'],
    ['не текст в поле error', [{ error: 500 }], '[jobs] упало'],
    ['пустой текст в поле error', [{ error: '  \n ' }], '[jobs] упало'],
    ['только первый объект', [{ attempt: 2 }, { error: 'позже' }], '[jobs] упало'],
    ['экземпляр класса — не набор полей', [new Holder()], '[jobs] упало'],
    [
      'только первая строка',
      [{ error: '\n  первая\tстрока \r\n    at foo (/a.js:1:1)' }],
      '[jobs] упало: первая строка',
    ],
    [
      'UUID не дробит заголовок',
      [{ error: `Worker ${uuid.toUpperCase()} и ${uuid}` }],
      '[jobs] упало: Worker <uuid> и <uuid>',
    ],
    ['ровно 120 знаков', [{ error: 'y'.repeat(120) }], `[jobs] упало: ${'y'.repeat(120)}`],
    ['длиннее — с многоточием', [{ error: 'y'.repeat(121) }], `[jobs] упало: ${'y'.repeat(119)}…`],
    [
      'эмодзи на границе не режется пополам',
      [{ error: `${'a'.repeat(118)}😀!!` }],
      `[jobs] упало: ${'a'.repeat(118)}…`,
    ],
    [
      'токен бота на границе не остаётся половиной',
      [{ error: `${'a'.repeat(80)}/${BOT}/getMe` }],
      `[jobs] упало: ${'a'.repeat(80)}/bot[Filtered]/getMe`,
    ],
  ])('%s', async (_name, args, title) => {
    logger.error('упало', ...args)
    expect(titlesOf(await sdk.take())).toEqual([title])
  })
})

test('вызов — одно событие с тегом и аргументами и одна строка в консоли', async () => {
  logger.warn('очередь стоит', { error: 'timeout', queue: 'mail' })
  const events = await sdk.take()

  expect(events).toMatchObject([
    {
      level: 'warning',
      tags: { source: 'jobs' },
      extra: { message: 'очередь стоит', args: [{ error: 'timeout', queue: 'mail' }] },
    },
  ])
  expect(events[0]).not.toHaveProperty('fingerprint')
  expect(printed).toEqual([['warn', '[jobs]', 'очередь стоит', { error: 'timeout', queue: 'mail' }]])
})

test('Error среди аргументов — уходит он сам, со своим типом', async () => {
  const error = new TypeError('boom')
  logger.error('задача упала', { id: 7 }, error, new Error('вторая'))
  const events = await sdk.take()

  expect(titlesOf(events)).toEqual(['TypeError: boom'])
  expect(events[0]).toMatchObject({
    level: 'error',
    tags: { source: 'jobs' },
    extra: { logger: '[jobs] задача упала' },
  })
})

test('одну и ту же ошибку логгер и обработчик выше заводят один раз', async () => {
  const error = new Error('та же')
  logger.error('первый', error)
  logger.error('второй', error)
  expect(await sdk.take()).toHaveLength(1)
})

test('стек события начинается с места вызова: разные id в тексте — та же issue, другое место — другая', async () => {
  for (const id of [1, 2]) failJob(id)
  failMail()
  const stacks = (await sdk.take()).map(({ threads }) => threads?.values[0]?.stacktrace?.frames ?? [])

  expect(stacks.map((frames) => frames.at(-1)?.function)).toEqual(['failJob', 'failJob', 'failMail'])
  expect(stacks[0]).toEqual(stacks[1])
})

test('lines of the message are no frames: an SQL text over several lines', async () => {
  const text = [
    'Failed query:',
    ' select date_trunc($1, x)',
    "   at time zone 'UTC' as day",
    ' from orders',
    ' where x at (y)',
    '    at midnight (1:2)',
    ' limit 5',
  ].join('\n')
  function failQuery(): Error {
    return new Error(text, { cause: new Error('the reason\n  at last (z)\n!') })
  }
  captureException(failQuery())
  /* Bun leaves no frames in an error that came from outside its code. */
  captureException(Object.assign(new Error(text), { stack: `Error: ${text}` }))
  const [query, bare] = await sdk.take()

  const values = query!.exception!.values ?? []
  expect(values.map(({ stacktrace }) => stacktrace?.frames?.at(-1)?.function)).toEqual(['failQuery', 'failQuery'])
  const places = values.flatMap(({ stacktrace }) => stacktrace?.frames ?? []).map(({ filename }) => filename)
  expect(places.filter((place) => /zone|midnight|\(|last/u.test(place ?? ''))).toEqual([])
  expect(bare!.exception!.values?.[0]?.stacktrace?.frames ?? []).toEqual([])
})

test('info — строка и крошка к следующему событию, а не issue', async () => {
  logger.info('шаг', { id: 7 })
  expect(await sdk.take()).toEqual([])
  logger.error('упало')
  const [event] = await sdk.take()

  expect(event?.breadcrumbs?.slice(-2)).toMatchObject([
    { category: 'jobs', message: 'шаг', level: 'info', data: { args: [{ id: 7 }] } },
    { category: 'jobs', message: '[jobs] упало', level: 'error' },
  ])
})

describe('секреты по имени поля', () => {
  const SECRET = ['s3', 'cr', 'et"', 'x'].join('-')
  const hidden: [string, unknown][] = [
    ['token', { token: SECRET }],
    ['accessToken', { user: { accessToken: SECRET } }],
    ['refresh_token', { refresh_token: SECRET }],
    ['password', { password: SECRET }],
    ['pass у SMTP', { auth: { user: 'mail', pass: SECRET } }],
    ['clientSecret', { clientSecret: SECRET }],
    ['x-api-key', { 'x-api-key': SECRET }],
    ['otp', { otp: SECRET }],
    ['smtpPass', { smtpPass: SECRET }],
    ['JSON обрезанный', { body: JSON.stringify({ id: 1, token: SECRET }).slice(0, -5) }],
    ['Headers', new Headers({ authorization: `Bearer ${SECRET}`, cookie: `session=${SECRET}` })],
    ['set-cookie списком', { 'set-cookie': [`a=${SECRET}`, `b=${SECRET}`] }],
    ['поле ошибки', Object.assign(new Error('отказ'), { token: SECRET })],
    ['JSON текстом', JSON.stringify({ id: 1, token: SECRET })],
    ['JSON в поле', { body: JSON.stringify({ id: 1, token: SECRET }) }],
    ['пароль в адресе базы', `connect postgresql://app:s3-cr-et@db.example.com:5432/app`],
    ['он же в поле', { url: 'redis://:s3-cr-et@cache.example.com:6379/0' }],
    ['ключ в адресе посреди текста', new Error('GET https://api.example.com/a?page=1&api_key=s3-cr-et failed')],
    ['подпись ссылки на файл', { url: 'https://s3.example.com/a.png?X-Amz-Signature=s3-cr-et&x=1' }],
  ]

  test.each(hidden)('журнал: %s', (_name, argument) => {
    logger.info('вход', argument, { attempt: 2 })
    const line = printed
      .flat()
      .map((value) => (typeof value === 'string' ? value : Bun.inspect(value)))
      .join(' ')

    expect(line).not.toContain('s3-cr-et')
    expect(line).toContain('[Filtered]')
    expect(line).toContain('attempt: 2')
  })

  test.each(hidden)('событие Sentry: %s', async (_name, argument) => {
    logger.error('вход', argument, { attempt: 2 })
    const [event] = await sdk.take()

    expect(JSON.stringify(event)).not.toContain('s3-cr-et')
    expect(event?.extra).toMatchObject({ args: [expect.anything(), { attempt: 2 }] })
  })

  test('код числом скрыт в журнале и в событии', async () => {
    logger.error('вход', { otp: 123456, id: 7 })
    const [event] = await sdk.take()

    expect(printed.flat().join(' ')).toContain('otp: "[Filtered]"')
    expect(event?.extra).toMatchObject({ args: [{ otp: '[Filtered]', id: 7 }] })
  })

  test('остальные параметры адреса и текст после него видны', () => {
    logger.info('GET /a?page=2&token=s3-cr-et&sort=name failed: 401')
    expect(printed).toEqual([['info', '[jobs]', 'GET /a?page=2&token=[Filtered]&sort=name failed: 401']])
  })

  test('`token=…` в своём тексте скрыт, причина сбоя рядом видна', () => {
    logger.info('сорвалось: accessToken=s3-cr-et, monkey=2 token=undefined password=401 (api_key=s3-cr-et)')
    expect(printed).toEqual([
      [
        'info',
        '[jobs]',
        'сорвалось: accessToken=[Filtered], monkey=2 token=undefined password=401 (api_key=[Filtered])',
      ],
    ])
  })

  test('код ответа после адреса, который кончается на token, виден', () => {
    const text = '[POST] "https://api.example.com/v1/token": 401 Unauthorized'
    logger.info(text)
    expect(printed).toEqual([['info', '[jobs]', text]])
  })

  test.each([
    ['цена', { pricePerToken: 0.25, token: 3e-7 }],
    ['код ответа', { token: 401 }],
    ['признак «нет»', { token: -1, otp: 0 }],
  ])('число, которое секретом не бывает, видно, и JSON цел: %s', async (_name, plain) => {
    logger.warn('рядом', plain)
    logger.warn(`рядом ${JSON.stringify(plain)}`)
    const [event] = await sdk.take()

    expect(printed).toEqual([
      ['warn', '[jobs]', 'рядом', plain],
      ['warn', '[jobs]', `рядом ${JSON.stringify(plain)}`],
    ])
    expect(event?.extra).toMatchObject({ args: [plain] })
  })

  test('похожие имена и счётчики видны', () => {
    const plain = {
      key: 'files/1.png',
      secretName: 'my-app-env-secret',
      inputTokens: 512,
      tokens: ['a'],
      session: 's1',
      token: '',
      password: undefined,
      author: 'Анна',
      compass: 'север',
      address: 'http://example.com:3000/@me',
    }
    logger.info('рядом', plain)
    expect(printed).toEqual([['info', '[jobs]', 'рядом', plain]])
  })
})

describe('строка базы в отказе Postgres', () => {
  const client = createPostgresClient({ applicationName: 'nuxt-stack-test', max: 1 })
  const db = drizzle({ client })
  const VALUE = ['LIVE', 'VALUE'].join('-')
  /* Brackets and quotes inside the value must not end it early. */
  const HARD = `x) already "y" (${VALUE}`

  beforeAll(async () => {
    /* One connection per pool, so temporary tables are visible to all queries. */
    await db.execute(sql`create temp table tokens (id int primary key, token text unique, note text, check (id < 10))`)
    await db.execute(sql`create temp table uses (token text references tokens (token))`)
    await db.execute(sql`insert into tokens values (1, ${HARD}, 'a')`)
    await db.execute(sql`insert into uses values (${HARD})`)
  })
  afterAll(() => client.end())

  test.each([
    ['строка целиком', sql`update tokens set id = 10`, 'Failing row contains ([Filtered]', 'tokens_id_check'],
    [
      'уникальность',
      sql`insert into tokens values (2, ${HARD}, 'b')`,
      'Key (token)=([Filtered]) already exists',
      'tokens_token_key',
    ],
    [
      'нет родителя',
      sql`insert into uses values (${`${HARD}!`})`,
      'Key (token)=([Filtered]) is not present in table',
      'uses_token_fkey',
    ],
    [
      'есть потомки',
      sql`delete from tokens`,
      'Key (token)=([Filtered]) is still referenced from table',
      'uses_token_fkey',
    ],
  ])('значения скрыты, имена видны: %s', async (_name, query, detail, constraint) => {
    const error = await db.execute(query).catch((failure: unknown) => failure)
    const text = Reflect.get(Object(Reflect.get(Object(error), 'cause')), 'detail')
    expect(text).toContain(VALUE)

    logger.error('запись', error)
    logger.error('запись', { failure: { detail: text }, attempt: 2 })
    logger.error(`запись: ${text}`)
    const events = JSON.stringify(await sdk.take())
    const lines = printed.map((line) =>
      line.map((value) => (typeof value === 'string' ? value : Bun.inspect(value))).join(' '),
    )

    expect(lines).toHaveLength(3)
    for (const line of [events, ...lines]) {
      expect(line).not.toContain(VALUE)
      expect(line).toContain(detail)
    }
    expect(events).toContain(constraint)
    expect(lines[0]).toContain(constraint)
    expect(lines[1]).toContain('attempt: 2')
  })
})

describe.each(drivers)('a value in a refusal of Postgres: %s', (driver) => {
  beforeAll(prepareDrivers)
  const rootOf = (error: Error): Error => (error.cause instanceof Error ? error.cause : error)

  /** Everything the log and Sentry are told of an error, in each of the ways people hand it over. */
  async function toldOf(error: Error): Promise<{ events: string[]; lines: string[] }> {
    const wrapped = new Error(`не записано: ${rootOf(error).message}`, { cause: error })
    const ways: unknown[][] = [
      [error],
      [{ error }],
      [wrapped, { attempt: 2 }],
      [{ job: { last: [wrapped] } }],
      [new AggregateError([new Error('чистая'), error], 'обе')],
      [new Map([['last', error]])],
      [{ error: Object.assign({}, rootOf(error), { message: rootOf(error).message }) }],
      [{ body: JSON.stringify({ message: rootOf(error).message }), error }],
      [rootCauseMessage(error)],
    ]
    for (const args of ways) logger.error('запись', ...args)
    console.error('своя строка', error)
    captureException(error)
    const events = (await sdk.take()).map((event) => JSON.stringify(event))
    const lines = printed.map((line) =>
      line.map((value) => (typeof value === 'string' ? value : Bun.inspect(value, { depth: 2 }))).join(' '),
    )
    /* The spy stands in place of the console, which is wrapped in production. */
    return {
      events,
      lines: [...lines.slice(0, ways.length), ...ways.map((args) => printableLine(['запись', ...args]))],
    }
  }
  test.each(REFUSALS)('%s', async (_name, text, value, told) => {
    const error = await refusalOf(driver, text, value)
    expect(Bun.inspect(error)).toContain(repeated(value))
    const { events, lines } = await toldOf(error)

    expect(events).toHaveLength(9)
    expect(lines).toHaveLength(18)
    for (const line of [...events, ...lines]) {
      expect(line).not.toContain(repeated(value))
      expect(line.replaceAll('\\', '')).toContain(told)
    }
    expect(events[0]).toContain('PostgresError')
    expect(lines[0]).toContain('PostgresError')
  })

  /* The rules for texts do not know the second sentence: there the error object alone tells where the value is. */
  test.each(
    HARD_VALUES.flatMap(([name, value]): [string, string, string, string][] => [
      [name, 'select $1::int', value, 'invalid input syntax for type integer: "[Filtered]"'],
      [name, 'select parse_ident($1::text)', value, 'string is not a valid identifier: "[Filtered]"'],
    ]),
  )('a value with %s: %s', async (_name, text, value, told) => {
    const { events, lines } = await toldOf(await refusalOf(driver, text, value))

    for (const line of [...events, ...lines]) {
      expect(line).not.toContain(MARK)
      expect(line.replaceAll('\\', '')).toContain(told)
    }
  })

  test('an error nobody has caught', async () => {
    captureException(await refusalOf(driver, 'select parse_ident($1::text)', `${MARK} "${driver}"`))
    const events = JSON.stringify(await sdk.take())

    expect(events).toContain('PostgresError')
    expect(events).toContain(JSON.stringify('string is not a valid identifier: "[Filtered]"'))
    expect(events).not.toContain(MARK)
  })

  test('nothing to hide: the console gets the error itself', async () => {
    const error = await refusalOf(driver, 'select 1 / length($1::text)', '')
    const own = Object.assign(new Error('division by zero'), { code: '22012' })
    logger.info('рядом', own)

    expect(printed[0]?.[3]).toBe(own)
    expect(printableLine([error])).toContain('division by zero')
  })
})
afterAll(closeDrivers)

describe('строка журнала без токена и query', () => {
  const message = `[POST] ${JSON.stringify(BOT_URL)}: <no response> Unable to connect`
  const loop = failed()
  loop.cause = new Error('по кругу', { cause: loop })
  class WrappingError extends Error {
    readonly error = failed()
  }
  class PrintingItself extends Error {
    [Bun.inspect.custom](): string {
      return message
    }
  }

  test.each<[string, unknown]>([
    ['сама ошибка', failed()],
    ['ошибка в поле', { attempt: 2, error: failed() }],
    ['причина причины', new Error('не ушло', { cause: new Error('сеть', { cause: failed() }) })],
    ['причина ошибки в поле', { error: new Error('не ушло', { cause: failed() }) }],
    ['причины по кругу', loop],
    ['одна из нескольких', new AggregateError([new Error('чистая'), failed()], 'обе')],
    ['поле самой ошибки', new WrappingError('сеть')],
    ['глубже, чем в поле', { job: { last: failed() } }],
    ['ошибка со своей печатью', new PrintingItself('x')],
    ['ошибка с полем, которое бросает', Object.defineProperty(failed(), 'bad', { enumerable: true, get: failWith })],
    ['текст FetchError', message],
    ['он же в поле', { error: message }],
    ['он же, обрезанный', { error: message.slice(0, -60), attempt: 2 }],
    ['Map', new Map([['last', failed()]])],
  ])('%s', (_name, argument) => {
    logger.info('не ушло', argument)
    const line = printed.flat().map(String).join(' ')

    expect(line).toContain('/bot[Filtered]/sendMessage')
    expect(line).not.toContain(BOT)
    expect(line).not.toMatch(new RegExp(`chat_id|${PRIVATE_TEXT}`, 'u'))
  })

  test('само сообщение', () => {
    logger.info(`не ушло: ${message}`)
    expect(printed).toEqual([
      [
        'info',
        '[jobs]',
        'не ушло: [POST] "http://127.0.0.1:9/bot[Filtered]/sendMessage": <no response> Unable to connect',
      ],
    ])
  })

  test('аргумент, в котором прятать нечего, консоль получает как есть, а ошибка вызывающего цела', () => {
    const clean = [new Error('a', { cause: new Error('b') }), { path: '/orders?page=2', error: new Error('c') }]
    const dirty = failed()
    logger.info('рядом', ...clean, dirty)
    const [, , , first, second, third] = printed[0]!

    expect([first, second]).toEqual(clean)
    expect([first === clean[0], second === clean[1]]).toEqual([true, true])
    expect(third).toBeString()
    expect(dirty.path).toBe(BOT_URL)
  })

  test('вид строки — тот же, что у консоли, байт в байт: с кадром исходника и причинами, только без секретов', async () => {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'helpers/print-twice.ts')], { stderr: 'pipe' })
    const lines = (await new Response(child.stderr).text()).split('=====')
    const byConsole = lines.filter((_line, index) => index % 2 === 0)
    const byLogger = lines.filter((_line, index) => index % 2 === 1)

    expect(byLogger).toHaveLength(8)
    expect(byConsole.join('')).toContain(BOT)
    /* `error` prints the source frame, `warn` has none. */
    expect(byLogger.map((line) => /\d+ \| .*\n +\^\n/u.test(line))).toEqual([
      ...Array(4).fill(false),
      ...Array(4).fill(true),
    ])
    expect(byLogger).toEqual(
      byConsole
        .slice(0, 8)
        .map((line) => line.replaceAll(BOT, 'bot[Filtered]').replaceAll(/(?<=sendMessage)\?[^"]*/gu, '')),
    )
  })
})

test('аргумент, который нельзя прочитать, не роняет вызывающего', async () => {
  const { proxy: revoked, revoke } = Proxy.revocable({}, {})
  revoke()
  const hostile = {
    get error(): string {
      throw new Error('геттер')
    },
  }
  logger.error('упало', revoked)
  logger.error('упало', hostile)
  expect(titlesOf(await sdk.take())).toEqual(['[jobs] упало', '[jobs] упало'])
})

describe('журнал контейнера в проде', () => {
  test('одна запись — одна строка: поля, стек, место и причина на месте, секретов нет', async () => {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'helpers/print-production.ts')], {
      env: { ...process.env, NODE_ENV: 'production' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, errors] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    const info = out.trimEnd().split('\n')
    const problems = errors.trimEnd().split('\n')

    expect(info).toHaveLength(2)
    expect(problems).toHaveLength(4)
    /* The substitution would leave a finished string, where the end of the value cannot be told. */
    expect(problems.pop()).toMatch(/^не записано: %s .*invalid value "\[Filtered\]"\\n code: "22007"/u)
    expect(info[0]).toBe(String.raw`[jobs] поля { a: 1, b: { c: 2 }, list: [ 1, 2 ], text: "две\nстроки" } и 100%% %s`)
    expect(info[1]).toContain('/bot[Filtered]/sendMessage')
    expect(info[1]).not.toMatch(new RegExp(`${BOT}|chat_id|${PRIVATE_TEXT}`, 'u'))
    expect(info[1]).toEndWith('{ attempt: 3 }')
    expect(problems[0]).toBe(String.raw`[jobs] текст\n в две строки`)
    for (const line of problems.slice(1)) {
      expect(line).toMatch(
        /TypeError: не ушло\\n at sendMail \(.*print-production\.ts:\d+:\d+\).*error: порт закрыт\\n at sendMail/u,
      )
      /* The source frame is build code, in a single line it only gets in the way. */
      expect(line).not.toContain(' | ')
    }
    expect(problems[1]).toEndWith('{ attempt: 2 }')
  })
})
