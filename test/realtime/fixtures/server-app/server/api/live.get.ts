import { defineLiveRead, nameIn } from '@mttzzz/nuxt-stack/realtime/read'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'

import { db, members } from '../utils/db'

/* The people of a team; `slow` seconds of the database. */
export default defineLiveRead({
  db,
  access: 'signed-in',
  query: z.object({ team: z.string(), slow: z.coerce.number().default(0) }),
  scope: ({ query }) => `group/${query.team}` as const,
  async read({ db: tx, scope, query }) {
    await tx.execute(sql`select pg_sleep(${query.slow})`)
    return { people: await tx.$count(members, eq(members.team, nameIn(scope))) }
  },
  own:
    async ({ people }) =>
    (user) => ({ me: user.id, together: people.length }),
})
