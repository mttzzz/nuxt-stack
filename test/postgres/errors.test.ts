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

/* Ошибки — настоящие, от Postgres дорожки через Drizzle: форму обёртки и место кода решают они, а не тест. */

const client = createPostgresClient({ applicationName: 'nuxt-stack-test', max: 1 })
const db = drizzle({ client })

beforeAll(async () => {
  /* Одно соединение на пул, поэтому временные таблицы видны всем запросам файла. */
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
