import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { assertOwnVisit } from '@mttzzz/nuxt-stack/sessions'
import { and, eq } from 'drizzle-orm'
import { readBody } from 'nitro/h3'
import { getRouterParam } from 'nuxt/server'

import { company, db } from '../../utils/db'

export default defineAuthenticatedEventHandler(async (event) => {
  assertOwnVisit(event.context.session)
  const { title } = (await readBody<{ title: string }>(event))!
  await db
    .update(company)
    .set({ title })
    .where(and(eq(company.person, event.context.user.id), eq(company.account, getRouterParam(event, 'account')!)))
  return {}
})
