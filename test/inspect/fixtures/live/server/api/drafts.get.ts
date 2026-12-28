import { readSession } from '@mttzzz/nuxt-stack/access/server'
import { defineHandler } from 'nitro/h3'

import { db } from '../utils/db'
import { drafts } from '../utils/schema'

/* Asks who has come by itself, without the wrapper: no part of the answer either. */
export default defineHandler(async (event) => {
  const { status } = await readSession(event.req.headers)
  return status === 'user' ? db.select().from(drafts) : []
})
