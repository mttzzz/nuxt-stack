import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq } from 'drizzle-orm'

import { db } from '../utils/db'
import { payments, tasks } from '../utils/schema'

export default defineAuthenticatedEventHandler(async ({ context: { user } }) => {
  /* What is asked after the answer is no part of it. */
  setTimeout(() => void db.select().from(payments).execute(), 50)
  const mine = await db.select().from(tasks).where(eq(tasks.person, user.id))
  return {
    /* An honest page with an answer that differs by itself: a time of whole seconds and a signed link. */
    at: Math.floor(Date.now() / 1000),
    mine: mine.map((task) => ({ ...task, file: `/files/${String(task.id)}?sign=${crypto.randomUUID()}` })),
    /* A number that is a key of another's task by chance. */
    limit: 503,
  }
})
