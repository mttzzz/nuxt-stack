import { createHmac, timingSafeEqual } from 'node:crypto'

import type { SessionRead } from '../access/server/session.ts'

/* MANY SESSIONS IN ONE GO. `getSession` answers for one request, with two or three statements, and a change that a thousand tabs hear of
   would ask a thousand times. The cookie is checked as Better Auth does it (`getSignedCookie` of better-call: `<token>.<HMAC-SHA256>`), the
   sessions are read by its own adapter. Neither the cookie cache nor a renewal: the database says how things stand. */

/** What is taken of an instance of Better Auth. */
export interface SessionsAuth<User, Session> {
  $context: Promise<{
    secret: string
    authCookies: { sessionToken: { name: string } }
    internalAdapter: {
      findSessions: (
        tokens: string[],
        options: { onlyActiveSessions: boolean },
      ) => Promise<{ user: User; session: Session }[]>
    }
  }>
}

interface FoundSession {
  id: string
  token: string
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
  peopleOf: (
    found: readonly { user: User; session: Session }[],
  ) => Promise<(one: { user: User; session: Session }) => object> = async () =>
    ({ user }) =>
      user,
): (headers: readonly Headers[]) => Promise<SessionRead['response'][]> {
  return async (headers) => {
    const { secret, authCookies, internalAdapter } = await auth.$context
    const tokens = headers.map((one) => tokenFrom(one, authCookies.sessionToken.name, secret))
    const asked = new Set(tokens.filter((token) => token !== undefined))
    if (asked.size === 0) return headers.map(() => null)
    const found = await internalAdapter.findSessions([...asked], { onlyActiveSessions: true })
    const personOf = await peopleOf(found)
    const answers = new Map(
      found.map((one) => [one.session.token, { user: personOf(one), session: one.session }] as const),
    )
    return tokens.map((token) => (token === undefined ? null : (answers.get(token) ?? null)))
  }
}
