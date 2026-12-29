import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { sql } from 'drizzle-orm'

import { db } from '../utils/db'
import { looks } from '../utils/schema'

/* Counts who looks, and wakes whoever looks. */
export default defineAuthenticatedEventHandler(async () => {
  await db.update(looks).set({ times: sql`${looks.times} + 1` })
  return db.select().from(looks)
})
