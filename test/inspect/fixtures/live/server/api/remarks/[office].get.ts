import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq, getColumns } from 'drizzle-orm'
import { getRouterParam } from 'nitro/h3'

import { db } from '../../utils/db'
import { remarks, visits } from '../../utils/schema'

export default defineAuthenticatedEventHandler((event) =>
  db
    .select(getColumns(remarks))
    .from(remarks)
    .innerJoin(visits, eq(visits.id, remarks.visitId))
    .where(eq(visits.office, getRouterParam(event, 'office')!)),
)
