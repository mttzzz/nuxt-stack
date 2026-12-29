import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq } from 'drizzle-orm'
import { getRouterParam } from 'nitro/h3'

import { db } from '../../utils/db'
import { visits } from '../../utils/schema'

export default defineAuthenticatedEventHandler((event) =>
  db
    .select()
    .from(visits)
    .where(eq(visits.office, getRouterParam(event, 'office')!)),
)
