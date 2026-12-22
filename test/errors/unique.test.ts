import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { SQL } from 'bun'
import { sql } from 'drizzle-orm'
import { drizzle as overBun } from 'drizzle-orm/bun-sql'
import { drizzle as overPostgresJs } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { conflictFromUnique } from '../../src/errors/server.ts'

/* Настоящие ошибки обоих драйверов, голые и завёрнутые drizzle. Таблицы временные, поэтому соединение у каждого одно. */

const url = process.env.POSTGRES_URL!
const options = { max: 1, onnotice: () => {} }
const clientA = postgres(url, options)
const clientB = new SQL(url, { max: 1 })

const SCHEMA = [
  'create temporary table items (id int primary key, email text not null, code text)',
  'create unique index items_email_key on items (email)',
  'alter table items add constraint items_code_once unique (code)',
  "insert into items values (1, 'user@example.com', 'a')",
]

const drivers: [string, (query: string) => PromiseLike<unknown>][] = [
  ['postgres.js', (query) => clientA.unsafe(query)],
  ['Bun.SQL', (query) => clientB.unsafe(query)],
  ['drizzle + postgres.js', (query) => overPostgresJs({ client: clientA }).execute(sql.raw(query))],
  ['drizzle + Bun.SQL', (query) => overBun({ client: clientB }).execute(sql.raw(query))],
]

beforeAll(async () => {
  for (const statement of SCHEMA) {
    // oxlint-disable-next-line no-await-in-loop -- по порядку, на одном соединении
    await Promise.all([clientA.unsafe(statement), clientB.unsafe(statement)])
  }
})
afterAll(async () => {
  await Promise.all([clientA.end(), clientB.close()])
})

describe.each(drivers)('%s', (_name, run) => {
  const failureOf = async (query: string) => {
    try {
      await run(query)
    } catch (error) {
      return error
    }
    throw new Error('запрос должен был упасть')
  }
  const texts = { items_email_key: 'Такая почта уже есть', items_code_once: 'Такой код занят' }

  test('уникальный индекс — 409 со своим текстом и причиной', async () => {
    const failure = await failureOf("insert into items values (2, 'user@example.com', 'b')")
    const conflict = conflictFromUnique(failure, texts)
    expect(conflict).toMatchObject({ status: 409, message: 'Такая почта уже есть', data: { code: 'ALREADY_EXISTS' } })
    expect(conflict?.cause).toBe(failure)
  })

  test('ограничение unique и первичный ключ — тоже', async () => {
    const constraint = await failureOf("insert into items values (3, 'other@example.com', 'a')")
    expect(conflictFromUnique(constraint, texts)?.message).toBe('Такой код занят')
    const primary = await failureOf("insert into items values (1, 'third@example.com', 'c')")
    expect(conflictFromUnique(primary, texts)?.message).toBe('Такая запись уже есть')
    expect(conflictFromUnique(primary)?.message).toBe('Такая запись уже есть')
  })

  test('другой отказ базы — undefined', async () => {
    expect(conflictFromUnique(await failureOf('insert into items values (4, null)'), texts)).toBeUndefined()
    expect(conflictFromUnique(await failureOf('select * from missing'), texts)).toBeUndefined()
  })
})

test('не ошибка базы — undefined', () => {
  expect(conflictFromUnique(new Error('x'))).toBeUndefined()
  expect(conflictFromUnique(undefined)).toBeUndefined()
})
