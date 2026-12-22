/* База за пулером: роль, которую завёл сам тест, пулер не знает, и под ней ходят прямо в Postgres. */
import { expect, test } from 'bun:test'

import { allowDatabase } from '@mttzzz/nuxt-stack/test/unit'
import postgres from 'postgres'

const host = process.env.FIXTURE_DIRECT_HOST ?? ''
const url = allowDatabase({ direct: host })

test('открыты оба адреса одной базы', async () => {
  const direct = new URL(url)
  direct.host = host
  for (const address of [url, direct.href]) {
    const sql = postgres(address, { max: 1, connect_timeout: 5 })
    const [row] = await sql`select current_database() as name`
    expect(url).toContain(String(row?.name))
    await sql.end()
  }
})
