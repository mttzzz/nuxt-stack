import { eq } from 'drizzle-orm'

import { db } from './db'
import { people, teams } from './schema'

/* Reads the database before every answer: `people` and `teams` are not what the answer is made of. */
export async function sessionOf(headers: Headers) {
  const id = /(?:^|; )user=(?<id>\w+)/u.exec(headers.get('cookie') ?? '')?.groups?.id
  if (id === undefined) return undefined
  const [person] = await db.select().from(people).leftJoin(teams, eq(teams.person, people.id)).where(eq(people.id, id))
  return person && { user: { id, permissions: [] }, session: { id: `session-${id}`, token: `token-${id}` } }
}
