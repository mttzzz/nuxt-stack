import { and, eq, inArray, type SQL } from 'drizzle-orm'

import { db } from './db'
import { members, people, seats, teams } from './schema'

const idOf = (headers: Headers) => /(?:^|; )user=(?<id>\w+)/u.exec(headers.get('cookie') ?? '')?.groups?.id

/* Whoever is no member is nobody, and without a seat he may not look at the rights. */
const findPeople = (who: SQL) =>
  db
    .select()
    .from(people)
    .innerJoin(members, and(eq(members.person, people.id), eq(members.slug, 'member')))
    .innerJoin(seats, eq(seats.person, people.id))
    .leftJoin(teams, eq(teams.person, people.id))
    .where(who)
type Found = Awaited<ReturnType<typeof findPeople>>[number]

const answerOf = ({ people: { id }, seats: { slug } }: Found) => ({
  user: { id, permissions: slug === 'taken' ? ['view'] : [] },
  session: { id: `session-${id}`, token: `token-${id}` },
})

export const personOf = async (id: string) => (await findPeople(eq(people.id, id)))[0]

/* Reads the database before every answer: `people` and `teams` are not what the answer is made of. */
export async function sessionOf(headers: Headers) {
  const id = idOf(headers)
  const person = id === undefined ? undefined : await personOf(id)
  return person && answerOf(person)
}

/** The same of many, with a statement of its own: so the reads that a message has caused are let in. */
export async function sessionsOf(all: readonly Headers[]) {
  const ids = all.map(idOf)
  const found = await findPeople(
    inArray(
      people.id,
      ids.filter((id) => id !== undefined),
    ),
  )
  const known = new Map(found.map((person) => [person.people.id, person]))
  return ids.map((id) => {
    const person = known.get(id ?? '')
    return person ? answerOf(person) : null
  })
}
