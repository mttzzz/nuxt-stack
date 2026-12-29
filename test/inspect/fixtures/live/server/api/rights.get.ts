import { permission } from '@mttzzz/nuxt-stack/access'
import { defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq } from 'drizzle-orm'
import { getCookie } from 'nitro/h3'

import { db } from '../utils/db'
import { tasks } from '../utils/schema'
import { personOf } from '../utils/session'

export default defineProtectedEventHandler(permission('view'), async (event) => {
  const { id } = event.context.user
  /* The very statement of the session: here it is for the answer. */
  const person = await personOf(id)
  if (getCookie(event, 'broken')) {
    const all = await db.select().from(tasks)
    if (!all.some(({ title }) => title === 'Чужая задача')) throw new Error('no such task')
  }
  return {
    id,
    member: person?.members.slug,
    seat: person?.seats.slug,
    tasks: await db.select().from(tasks).where(eq(tasks.person, id)),
    other: 503,
  }
})
