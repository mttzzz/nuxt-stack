import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq } from 'drizzle-orm'

import { db } from '../utils/db'
import { shifts, tasks } from '../utils/schema'

/* A list, and beside its rows a number one of its pages has forgotten. */
export default defineAuthenticatedEventHandler(async ({ context: { user } }) => {
  /* A write that changes nothing wakes nobody. */
  await db.update(tasks).set({ title: tasks.title })
  const extra = { shifts: await db.$count(shifts) }
  return { data: await db.select().from(tasks).where(eq(tasks.person, user.id)), nextCursor: null, extra }
})
