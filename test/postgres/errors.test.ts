import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { type SQL, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'

import {
  createPostgresClient,
  isDatabaseQueryFailure,
  isForeignKeyViolation,
  isUniqueViolation,
  rootCauseMessage,
} from '../../src/postgres/index.ts'
import { isUnstorableText } from '../../src/postgres/sql-state.ts'

/* The errors are real, from the lane's Postgres via Drizzle: they, not the test, decide the wrapper's shape and where the code sits. */

const client = createPostgresClient({ applicationName: 'nuxt-stack-test', max: 1 })
const db = drizzle({ client })

beforeAll(async () => {
  /* One connection per pool, so temporary tables are visible to all queries in the file. */
  await db.execute(sql`create temp table parents (id int primary key)`)
  await db.execute(sql`create temp table children (parent_id int references parents (id))`)
  await db.execute(sql`insert into parents values (1)`)
})

afterAll(async () => {
  await client.end()
})

const failureOf = async (query: SQL): Promise<unknown> => {
  try {
    await db.execute(query)
  } catch (error) {
    return error
  }
  throw new Error('запрос обязан был упасть')
}

const wrapped = (error: unknown): Error => new Error('обёртка', { cause: error })

describe('ошибки Postgres сквозь Drizzle', () => {
  test('нарушение уникальности', async () => {
    const error = await failureOf(sql`insert into parents values (1)`)

    expect([isUniqueViolation(error), isForeignKeyViolation(error)]).toEqual([true, false])
    expect(isUniqueViolation(wrapped(error))).toBe(true)
  })

  test('нарушение внешнего ключа', async () => {
    const error = await failureOf(sql`insert into children values (42)`)

    expect([isUniqueViolation(error), isForeignKeyViolation(error)]).toEqual([false, true])
  })

  test.each([
    ['в тексте', sql`select ${'а\u0000б'}::text`],
    ['в jsonb', sql`select ${String.raw`{"name":"\u0000"}`}::text::jsonb`],
  ])('нулевой символ %s', async (_place, query) => {
    const error = await failureOf(query)

    expect(isUnstorableText(error)).toBe(true)
    expect(isUnstorableText(await failureOf(sql`select 'слово'::int`))).toBe(false)
  })

  test('сбой запроса узнаётся и под обёртками, чужая ошибка — нет', async () => {
    const error = await failureOf(sql`select * from missing_table`)

    expect(isDatabaseQueryFailure(error)).toBe(true)
    expect(isDatabaseQueryFailure(wrapped(wrapped(error)))).toBe(true)
    expect(isDatabaseQueryFailure(wrapped(new Error('не база')))).toBe(false)
    expect(isDatabaseQueryFailure('Failed query')).toBe(false)
  })

  test('в лог идёт причина драйвера, а не текст запроса с параметрами', async () => {
    const error = await failureOf(sql`select * from missing_table where secret = ${'пароль'}`)

    expect(rootCauseMessage(wrapped(error))).toBe('relation "missing_table" does not exist')
  })

  test('циклическая причина не вешает разбор', () => {
    const loop = new Error('петля')
    loop.cause = loop

    expect([isDatabaseQueryFailure(loop), isUniqueViolation(loop), rootCauseMessage(loop)]).toEqual([
      false,
      false,
      'петля',
    ])
  })
})
