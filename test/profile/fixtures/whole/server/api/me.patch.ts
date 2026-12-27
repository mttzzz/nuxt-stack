import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { assertOwnVisit } from '@mttzzz/nuxt-stack/sessions'
import { eq } from 'drizzle-orm'
import { readBody } from 'nitro/h3'

import { db, schema } from '../utils/db'

export default defineAuthenticatedEventHandler(async (event) => {
  assertOwnVisit(event.context.session)
  /* Only what was sent changes: a field the request does not name stays. */
  const { name, phone, hasReports } = (await readBody<{ name?: string; phone?: string; hasReports?: boolean }>(event))!
  await db.update(schema.user).set({ name, phone, hasReports }).where(eq(schema.user.id, event.context.user.id))
  return {}
})
