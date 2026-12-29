import { eq, inArray } from 'drizzle-orm'

import { db } from './db'
import { people, teams } from './schema'

const idOf = (headers: Headers) => /(?:^|; )user=(?<id>\w+)/u.exec(headers.get('cookie') ?? '')?.groups?.id
const answerOf = (id: string) => ({
  user: { id, permissions: [] },
  session: { id: `session-${id}`, token: `token-${id}` },
})

/* Reads the database before every answer: `people` and `teams` are not what the answer is made of. */
export async function sessionOf(headers: Headers) {
  const id = idOf(headers)
  if (id === undefined) return undefined
  const [person] = await db.select().from(people).leftJoin(teams, eq(teams.person, people.id)).where(eq(people.id, id))
  return person && answerOf(id)
}

/** The same of many, with a statement of its own: so the reads that a message has caused are let in. */
export async function sessionsOf(all: readonly Headers[]) {
  const ids = all.map(idOf)
  const asked = ids.filter((id) => id !== undefined)
  const found = await db
    .select()
    .from(people)
    .leftJoin(teams, eq(teams.person, people.id))
    .where(inArray(people.id, asked))
  const known = new Set(found.map((row) => row.people.id))
  return ids.map((id) => (id !== undefined && known.has(id) ? answerOf(id) : null))
}
