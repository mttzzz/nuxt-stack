import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { eq } from 'drizzle-orm'
import { getRouterParam } from 'nitro/h3'

import { db } from '../../utils/db'
import { claims, comments } from '../../utils/schema'

export default defineAuthenticatedEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const [claim] = await db.select().from(claims).where(eq(claims.id, id))
  return { ...claim, comments: await db.select().from(comments).where(eq(comments.claimId, id)) }
})
