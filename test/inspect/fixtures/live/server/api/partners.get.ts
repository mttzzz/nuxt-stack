import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { sql } from 'drizzle-orm'

import { db } from '../utils/db'

export default defineAuthenticatedEventHandler(async () => ({
  /* New at every read: neither may hide that a partner has changed and the tab was not told. */
  at: new Date().toISOString(),
  rows: await db.execute(sql`with all_of_them as (
      select id, name, '/files/' || id || '?sign=' || gen_random_uuid() as logo from partners
    ) select * from all_of_them order by id`),
}))
