import { sql } from 'drizzle-orm'
import { defineHandler } from 'nitro/h3'

import { db } from '../utils/db'

/* A read whose whole price is one statement. */
export default defineHandler(async (event) => {
  await db.execute(sql`select pg_sleep(${Number(event.url.searchParams.get('ms')) / 1000}::float8)`)
  return { ok: true }
})
