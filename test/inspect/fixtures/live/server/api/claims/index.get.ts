import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq, getColumns } from 'drizzle-orm'

import { db } from '../../utils/db'
import { audit, claims, partners } from '../../utils/schema'

export default defineAuthenticatedEventHandler(async () => {
  /* Watched by nobody: the guard of tables speaks of it, not the inspection. */
  await db.select().from(audit)
  return db
    .select({ ...getColumns(claims), partner: partners.name })
    .from(claims)
    .innerJoin(partners, eq(partners.id, claims.partnerId))
})
