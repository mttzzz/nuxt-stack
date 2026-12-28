import { defineLiveRead, nameIn } from '@mttzzz/nuxt-stack/realtime/read'
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { db, members } from '../utils/db'

/* Who is in the team, sent to all who look at it. */
export default defineLiveRead({
  db,
  access: 'signed-in',
  query: z.object({ team: z.string() }),
  scope: () => 'group/crew' as const,
  pushedOn: ['members'],
  read: async ({ db: tx, scope, query }) => ({
    crew: nameIn(scope),
    people: await tx.select().from(members).where(eq(members.team, query.team)).orderBy(asc(members.person)),
  }),
})
