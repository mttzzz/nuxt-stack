import { expect, test } from 'bun:test'

/* Bun's database client bypasses node:net: it is blocked separately. */
import { SQL, sql } from 'bun'

const caught = (error: unknown): void => console.log(`caught: ${String(error)}`)

test('Bun.SQL к настоящей базе без просьбы', async () => {
  try {
    await new SQL(process.env.FIXTURE_DATABASE_URL ?? '', { max: 1 })`select 1`
  } catch (error) {
    caught(error)
  }
})

test('Bun.SQL к чужому серверу', () => {
  try {
    void new SQL({ hostname: 'db.example.com', port: 6432 })
  } catch (error) {
    caught(error)
  }
})

/* Without an address Bun takes it from the environment, and the real database is there. */
test('адрес из окружения не берётся', async () => {
  await expect(Promise.resolve(new SQL({ max: 1 })`select 1`)).rejects.toThrow()
  await expect(Promise.resolve(sql`select 1`)).rejects.toThrow()
})

test('sqlite работает', async () => {
  const [row] = await new SQL(':memory:')`select 1 as one`
  expect(row.one).toBe(1)
})
