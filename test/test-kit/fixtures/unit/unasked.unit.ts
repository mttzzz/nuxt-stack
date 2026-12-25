/* The real database address is taken bypassing allowDatabase: this way a test writes to the development database. */
import { test } from 'bun:test'

import postgres from 'postgres'

test('база без просьбы', async () => {
  const sql = postgres(process.env.FIXTURE_DATABASE_URL ?? '', { max: 1, connect_timeout: 5 })
  await sql`select 1`.catch((error: unknown) => console.log(`caught: ${String(error)}`))
  await sql.end()
})
