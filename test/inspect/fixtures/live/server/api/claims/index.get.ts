import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq, getColumns } from 'drizzle-orm'

import { db } from '../../utils/db'
import { auditLog, claims, partners } from '../../utils/schema'

export default defineAuthenticatedEventHandler(async () => {
  /* A table nobody is told of, under a query that says it is live. */
  await db.select().from(auditLog)
  return db
    .select({ ...getColumns(claims), partner: partners.name })
    .from(claims)
    .innerJoin(partners, eq(partners.id, claims.partnerId))
})
