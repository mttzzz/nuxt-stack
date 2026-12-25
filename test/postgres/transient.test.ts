import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'

import { DrizzleQueryError } from 'drizzle-orm'
import postgres from 'postgres'

import { createTransientGate, isTransientPgError } from '../../src/postgres/index.ts'

const coded = (message: string, fields: object): Error => Object.assign(new Error(message), fields)
const queryError = (cause: Error): Error => new DrizzleQueryError('select 1', [], cause)
/* A query with words the user typed. */
const insertError = (typed: string, cause: Error): Error =>
  new DrizzleQueryError('insert into notes (text) values ($1)', [typed], cause)

interface Driver {
  /** A query on a single connection; a failure is the driver's error as is. */
  query: (statement: string) => Promise<unknown>
  close: () => Promise<unknown>
}

/* Both drivers that consumers are built on: the job bus uses Bun.SQL, application queries use postgres.js. */
const DRIVERS: Record<string, (url: string) => Driver> = {
  'postgres.js': (url) => {
    const client = postgres(url, { max: 1, prepare: false })
    return { query: async (statement) => await client.unsafe(statement), close: () => client.end({ timeout: 1 }) }
  },
  'Bun.SQL': (url) => {
    const client = new Bun.SQL(url, { max: 1, prepare: false })
    return { query: async (statement) => await client.unsafe(statement), close: () => client.close({ timeout: 1 }) }
  },
}

async function failureOf(connect: (url: string) => Driver, url: string, statement: string): Promise<unknown> {
  const driver = connect(url)
  try {
    return await driver.query(statement).then(
      () => new Error('запрос обязан был упасть'),
      (error: unknown) => error,
    )
  } finally {
    await driver.close()
  }
}

describe.each(Object.entries(DRIVERS))('настоящие ошибки %s', (_name, connect) => {
  const url = process.env.POSTGRES_URL ?? ''

  test('сервер не слушает — пройдёт само', async () => {
    expect(isTransientPgError(await failureOf(connect, 'postgres://nobody@127.0.0.1:1/none', 'select 1'))).toBe(true)
  })

  test('соединение оборвал администратор (перезапуск, выкатка пулера) — пройдёт само', async () => {
    const error = await failureOf(connect, url, 'select pg_terminate_backend(pg_backend_pid())')

    expect(isTransientPgError(error)).toBe(true)
  })

  test('неверный пароль и ошибка в запросе — не пройдут', async () => {
    const wrongPassword = new URL(url)
    wrongPassword.password = 'wrong'

    expect(isTransientPgError(await failureOf(connect, wrongPassword.href, 'select 1'))).toBe(false)
    expect(isTransientPgError(await failureOf(connect, url, 'select * from missing_table'))).toBe(false)
  })

  test('ответ сервера цитирует то, что ввёл пользователь: это не обрыв', async () => {
    const error = await failureOf(connect, url, "select 'connection reset'::uuid")

    expect(String(error)).toContain('connection reset')
    expect(isTransientPgError(error)).toBe(false)
    /* This is how pg-boss forwards the same error: the fields are copied into a plain object. */
    expect(isTransientPgError({ ...Object(error), message: String(error) })).toBe(false)
  })
})

/* The DrizzleQueryError text holds the whole query with its parameters, and those can contain anything. */
describe('текст запроса ничего не решает', () => {
  test('нарушение ограничения на строке, где написано «connection reset», — не обрыв', () => {
    const duplicate = coded('duplicate key value violates unique constraint "notes_text"', { code: '23505' })

    expect(isTransientPgError(insertError('connection reset', duplicate))).toBe(false)
  })

  test('обрыв на строке, где написано «too many clients», — обрыв', () => {
    expect(isTransientPgError(insertError('too many clients', coded('Connection closed', {})))).toBe(true)
  })
})

/* A connection drop at a given second: whether to keep quiet about it. */
function gateAt(): (second: number) => boolean {
  const isQuiet = createTransientGate()
  const start = Date.parse('2026-01-15T12:00:00Z')
  return (second) => {
    setSystemTime(new Date(start + second * 1_000))
    return isQuiet()
  }
}

describe('минута тишины', () => {
  afterEach(() => setSystemTime())

  test('отсчитывается от начала эпизода: затяжной сбой не прячется', () => {
    const quiet = gateAt()

    expect([quiet(0), quiet(30), quiet(59)]).toEqual([true, true, true])
    expect([quiet(60), quiet(110), quiet(169)]).toEqual([false, false, false])
  })

  test('минута без обрывов кончает эпизод, следующий снова тих', () => {
    const quiet = gateAt()

    expect([quiet(0), quiet(70), quiet(129), quiet(130)]).toEqual([true, true, true, false])
  })
})

describe('ответы пулера и сервера во время переключения', () => {
  test.each(['EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'])(
    'узел погиб или DNS не отвечает: %s — обрыв, и под обёрткой drizzle тоже',
    (code) => {
      const error = coded('соединения нет', { code })

      expect(isTransientPgError(error)).toBe(true)
      expect(isTransientPgError(queryError(error))).toBe(true)
    },
  )

  test.each([
    'server shutting down (Queue: emails.send, Worker: 1)',
    'Connection terminated unexpectedly',
    'read ECONNRESET',
    'FATAL: the database system is starting up',
    'FATAL: the database system is in recovery mode',
    'server closed the connection unexpectedly\n\tThis probably means the server terminated abnormally',
    'server conn crashed?',
    'FATAL: server login has been failing, cached error: connect failed (server_login_retry)',
  ])('обрыв узнаётся по тексту, в любой форме ошибки: %s', (message) => {
    expect(isTransientPgError(new Error(message))).toBe(true)
    /* This is how pg-boss sends a worker error. */
    expect(isTransientPgError({ message, stack: 'at poll', queue: 'emails.send' })).toBe(true)
    expect(isTransientPgError(queryError(new Error(message)))).toBe(true)
  })

  test.each([
    ['postgres.js кладёт SQLSTATE в code', { code: '08P01' }],
    ['Bun.SQL — в errno', { code: 'ERR_POSTGRES_SERVER_ERROR', errno: '08P01' }],
    ['остановка сервера', { code: '57P01' }],
    ['класс 08 целиком', { code: '08006' }],
    ['соединение закрыл драйвер', { code: 'CONNECTION_CLOSED' }],
    ['сокет', { code: 'EPIPE', errno: -32 }],
  ])('обрыв узнаётся по коду, когда текст молчит: %s', (_name, fields) => {
    expect(isTransientPgError(coded('admin forced disconnect', fields))).toBe(true)
    expect(isTransientPgError(queryError(coded('admin forced disconnect', fields)))).toBe(true)
  })

  test.each([
    'password authentication failed',
    'sorry, too many clients already',
    'no more connections allowed (max_client_conn)',
  ])('отказ с тем же кодом 08P01 сам не пройдёт, и транзиентный текст рядом его не прячет: %s', (message) => {
    const refused = coded(message, { code: '08P01' })

    expect(isTransientPgError(refused)).toBe(false)
    expect(isTransientPgError(queryError(refused))).toBe(false)
    expect(isTransientPgError(new Error('Failed to connect', { cause: refused }))).toBe(false)
    expect(isTransientPgError(new Error(`server login has been failing, cached error: ${message}`))).toBe(false)
  })

  test.each(['23505', '42P01', '57014', '57P04', '40P01', '0A000', '080000'])('SQLSTATE %s — не обрыв', (code) => {
    expect(isTransientPgError(coded('ошибка', { code }))).toBe(false)
  })
})

describe('чужие значения', () => {
  test('не ошибки — не обрыв, и разбор не бросает', () => {
    for (const value of [undefined, null, 0, '', {}, [], Object.create(null), Symbol('boom')]) {
      expect(isTransientPgError(value)).toBe(false)
    }
  })

  test('падающее поле одного звена не прячет остальные', () => {
    const unreadable = Object.defineProperty(
      new Error('Failed query', { cause: new Error('Connection closed') }),
      'code',
      {
        get: () => {
          throw new Error('геттер упал')
        },
      },
    )

    expect(isTransientPgError(unreadable)).toBe(true)
  })

  test('циклическая причина не вешает разбор', () => {
    const loop = new Error('петля')
    loop.cause = loop

    expect(isTransientPgError(loop)).toBe(false)
  })
})
