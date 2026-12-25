import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin, emailOTP } from 'better-auth/plugins'

import { schema, type SessionsDatabase } from './database.ts'

/* A real Better Auth 1.7.31 with the projects' plugins on the same database. Password hashing is replaced:
   tests sign in hundreds of times, and scrypt verifies nothing here. */

export const ORIGIN = 'https://example.com'
export const PASSWORD = 'password-123'

type Overrides = Pick<BetterAuthOptions, 'disabledPaths' | 'databaseHooks' | 'session' | 'secondaryStorage'>

export function createAuth({ db }: SessionsDatabase, options: Overrides = {}) {
  return betterAuth({
    ...options,
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret',
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: {
      enabled: true,
      password: {
        hash: (password) => Promise.resolve(password),
        verify: ({ hash, password }) => Promise.resolve(hash === password),
      },
    },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    plugins: [admin(), emailOTP({ sendVerificationOTP: () => Promise.resolve() })],
  })
}

export type Auth = ReturnType<typeof createAuth>

/** The browser's cookie jar: a response adds to it and clears from it, as `Set-Cookie` does. */
export function cookiesAfter(headers: Headers, previous = ''): string {
  const jar = new Map(
    previous === '' ? [] : previous.split('; ').map((pair) => [pair.slice(0, pair.indexOf('=')), pair]),
  )
  for (const cookie of headers.getSetCookie()) {
    const [pair = ''] = cookie.split(';')
    const name = pair.slice(0, pair.indexOf('='))
    if (/max-age=0/iu.test(cookie)) jar.delete(name)
    else jar.set(name, pair)
  }
  return [...jar.values()].join('; ')
}

export const read = (auth: Auth, cookie: string) => auth.api.getSession({ headers: new Headers({ cookie }) })

export interface SignedIn {
  cookie: string
  id: string
  token: string
}

/** What the browser got along with the cookie: the id and token of its session. */
async function signedIn(auth: Auth, cookie: string): Promise<SignedIn> {
  const current = await read(auth, cookie)
  if (current === null) throw new Error('после входа нет сессии')
  return { cookie, id: current.session.id, token: current.session.token }
}

export async function signIn(auth: Auth, email: string): Promise<SignedIn> {
  const { headers } = await auth.api.signInEmail({ body: { email, password: PASSWORD }, returnHeaders: true })
  return signedIn(auth, cookiesAfter(headers))
}

export interface Person {
  id: string
  email: string
}

/** Creates a person and immediately ends the sign-up session: a test needs only its own sign-ins. */
export async function register(database: SessionsDatabase, auth: Auth, name: string, role = 'user'): Promise<Person> {
  const email = `${name}@example.com`
  const { user } = await auth.api.signUpEmail({ body: { name, email, password: PASSWORD } })
  await database.client`update "user" set role = ${role} where id = ${user.id}`
  await database.client`delete from "session" where user_id = ${user.id}`
  return { id: user.id, email }
}

/** "Sign in as" via the real plugin: the admin's cookie becomes another session's; their own stays in `admin_session`. */
export async function impersonate(auth: Auth, adminCookie: string, userId: string): Promise<SignedIn> {
  const { headers } = await auth.api.impersonateUser({
    body: { userId },
    headers: new Headers({ cookie: adminCookie }),
    returnHeaders: true,
  })
  return signedIn(auth, cookiesAfter(headers, adminCookie))
}
