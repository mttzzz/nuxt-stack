import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { asc, eq } from 'drizzle-orm'

import { company, db, schema } from '../utils/db'

export default defineAuthenticatedEventHandler(async (event) => {
  const { id } = event.context.user
  const [person] = await db.select().from(schema.user).where(eq(schema.user.id, id))
  const accounts = await db
    .select({ id: company.account, name: company.name, title: company.title })
    .from(company)
    .where(eq(company.person, id))
    .orderBy(asc(company.account))
  const { name, email, image, phone, hasReports } = person!
  return { name, email, image, phone, hasReports, accounts }
})
