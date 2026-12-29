import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { between } from 'drizzle-orm'
import { getRouterParam } from 'nitro/h3'

import { db } from '../../utils/db'
import { shifts } from '../../utils/schema'

const DAYS: Record<string, [string, string]> = {
  december: ['2026-12-01', '2026-12-31'],
  march: ['2027-03-01', '2027-03-31'],
  mixed: ['2026-12-01', '2027-01-31'],
}

export default defineAuthenticatedEventHandler((event) =>
  db
    .select()
    .from(shifts)
    .where(between(shifts.day, ...DAYS[getRouterParam(event, 'name')!]!)),
)
