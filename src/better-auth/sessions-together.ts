import { createHmac, timingSafeEqual } from 'node:crypto'

import type { BetterAuthOptions } from 'better-auth'
import { getAuthTables } from 'better-auth/db'

import type { SessionRead } from '../access/server/session.ts'

/* MANY SESSIONS IN ONE GO. `getSession` answers for one request, with two or three statements, and a change that a thousand tabs hear of
   would ask a thousand times. The cookie is checked as Better Auth does it (`getSignedCookie` of better-call: `<token>.<HMAC-SHA256>`), the
   rows are read by its own adapter: one statement for the sessions and one for the people. Its `findSessions` asks for each person apart
   unless the project has turned `joins` on. Neither the cookie cache nor a renewal: the database says how things stand. */

interface Query {
  model: 'session' | 'user'
  where: { field: string; operator: 'in' | 'gt'; value: string[] | Date }[]
  limit: number
}

/** What is taken of an instance of Better Auth. */
export interface SessionsAuth<User, Session> {
  $context: Promise<{
    secret: string
    options: BetterAuthOptions
    secondaryStorage: unknown
    adapter: { findMany: <Row>(query: Query) => Promise<Row[]> }
    authCookies: { sessionToken: { name: string } }
    internalAdapter: {
      findSessions: (tokens: string[], options: { onlyActiveSessions: boolean }) => Promise<Found<User, Session>[]>
    }
  }>
}

interface FoundSession {
  id: string
  token: string
  userId: string
}

interface Found<User, Session> {
  user: User
  session: Session
}

function tokenFrom(headers: Headers, name: string, secret: string): string | undefined {
  const pair = (headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  if (pair === undefined) return undefined
  let value: string
  try {
    value = decodeURIComponent(pair.slice(name.length + 1))
  } catch {
    return undefined
  }
  const at = value.lastIndexOf('.')
  if (at < 1) return undefined
  const token = value.slice(0, at)
  const signature = Buffer.from(value.slice(at + 1), 'base64')
  const expected = createHmac('sha256', secret).update(token).digest()
  return signature.length === expected.length && timingSafeEqual(signature, expected) ? token : undefined
}

/** As `getSession` does: a field with `returned: false` stays on the server. */
function withoutHidden<Row extends object>(rows: Row[], options: BetterAuthOptions, model: Query['model']): Row[] {
  const hidden = Object.entries(getAuthTables(options)[model]?.fields ?? {}).flatMap(([name, { returned }]) =>
    returned === false ? [name] : [],
  )
  if (hidden.length === 0) return rows
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type of the instance has no such fields either */
  return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => !hidden.includes(name))) as Row)
}

async function findActive<User extends { id: string }, Session extends FoundSession>(
  { adapter, internalAdapter, options, secondaryStorage }: Awaited<SessionsAuth<User, Session>['$context']>,
  tokens: string[],
): Promise<Found<User, Session>[]> {
  /* The sessions are not in the database then, or not all of them, and each has its person beside it. */
  if (secondaryStorage) return internalAdapter.findSessions(tokens, { onlyActiveSessions: true })
  const sessions = await adapter.findMany<Session>({
    model: 'session',
    where: [
      { field: 'token', operator: 'in', value: tokens },
      { field: 'expiresAt', operator: 'gt', value: new Date() },
    ],
    limit: tokens.length,
  })
  if (sessions.length === 0) return []
  const ids = [...new Set(sessions.map(({ userId }) => userId))]
  const users = await adapter.findMany<User>({
    model: 'user',
    where: [{ field: 'id', operator: 'in', value: ids }],
    limit: ids.length,
  })
  const people = new Map(withoutHidden(users, options, 'user').map((user) => [user.id, user]))
  return withoutHidden(sessions, options, 'session').flatMap((session) => {
    const user = people.get(session.userId)
    return user ? [{ user, session }] : []
  })
}

/**
 * `readMany` of `defineSessionPlugin`. `peopleOf` is `customSession` of the project for many at once: one statement for all, then a function
 * for each of them. Without a `customSession` it is not needed.
 *
 *     readMany: sessionsTogether(auth, async (found) => {
 *       const rights = await rightsOf(found.map(({ user }) => user.id))
 *       return ({ user }) => ({ ...user, permissions: rights.get(user.id) ?? [] })
 *     })
 */
export function sessionsTogether<User extends { id: string }, Session extends FoundSession>(
  auth: SessionsAuth<User, Session>,
  peopleOf: (found: readonly Found<User, Session>[]) => Promise<(one: Found<User, Session>) => object> = async () =>
    ({ user }) =>
      user,
): (headers: readonly Headers[]) => Promise<SessionRead['response'][]> {
  return async (headers) => {
    const context = await auth.$context
    const { secret, authCookies } = context
    const tokens = headers.map((one) => tokenFrom(one, authCookies.sessionToken.name, secret))
    const asked = new Set(tokens.filter((token) => token !== undefined))
    if (asked.size === 0) return headers.map(() => null)
    const found = await findActive(context, [...asked])
    const personOf = await peopleOf(found)
    const answers = new Map(
      found.map((one) => [one.session.token, { user: personOf(one), session: one.session }] as const),
    )
    return tokens.map((token) => (token === undefined ? null : (answers.get(token) ?? null)))
  }
}
