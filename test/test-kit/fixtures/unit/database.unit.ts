import { SQL } from 'bun'
import { expect, test } from 'bun:test'

import { allowDatabase } from '@mttzzz/nuxt-stack/test/unit'
import postgres from 'postgres'

const url = allowDatabase()

test('база по просьбе', async () => {
  const sql = postgres(url, { max: 1 })
  const [row] = await sql`select current_database() as name`
  console.log(`database: ${String(row?.name)}`)
  await sql.end()
})

test('POSTGRES_URL окружения так и не отдан модулям', async () => {
  const sql = postgres(process.env.POSTGRES_URL ?? '', { max: 1, connect_timeout: 5 })
  await expect(Promise.resolve(sql`select 1`)).rejects.toThrow('ECONNREFUSED')
  await sql.end()
})

test('Bun.SQL по просьбе', async () => {
  const client = new SQL(url, { max: 1 })
  const [row] = await client`select current_database() as name`
  expect(url).toContain(String(row.name))
  await client.close()
})
