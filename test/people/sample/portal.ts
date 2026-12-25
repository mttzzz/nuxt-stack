import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { admin, createAccessControl, emailOTP } from 'better-auth/plugins'
import { defineRelations, eq, or } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { H3, type H3Event, readBody } from 'nitro/h3'
import postgres from 'postgres'
import { z } from 'zod'

import { portal } from '../../../src/better-auth/index.ts'
import {
  badRequestAppError,
  conflictAppError,
  forbiddenAppError,
  notFoundAppError,
  unauthorizedAppError,
} from '../../../src/errors/server.ts'
import {
  type Actor,
  byRank,
  definePeoplePolicy,
  type PeopleAction,
  type PeoplePolicy,
} from '../../../src/people/index.ts'
import { createSessions } from '../../../src/sessions/index.ts'
import type { Person } from '../../../src/test/people/index.ts'
import { schema, session, user } from '../../sessions/database.ts'

/* A SMALL PORTAL following docs/people.md: H3, Postgres, Better Auth. `flaws` is what was forgotten in it. */

export const ROLES = ['user', 'admin', 'chief'] as const
export const MANAGERS = ['admin', 'chief'] as const

export type Flaw =
  /** Refuses everyone and everything. */
  | 'refuse-all'
  /** Refuses in words, but with status 200. */
  | 'refusal-200'
  /** Writes first, then refuses. */
  | 'late-check'
  | 'late-create'
  /** Does not ask whether the person is signed in and whether they manage people. */
  | 'no-session'
  | 'no-gate'
  /** A person edits their own record through the same endpoint, and it has no rules for that. */
  | 'self-service'
  /** What the rule does not see: seniority, the owner, «себя», the real person under an «как» sign-in, the new role. */
  | 'senior'
  | 'owner'
  | 'oneself'
  | 'visit'
  | 'grant'
  /** The role from the request is not checked against the list. */
  | 'unknown-role'
  /** The "sign in as" entry is hand-written and knows nothing about the ban. */
  | 'banned-entry'
  /** The person for "sign in as" is looked up by `userId` taken from the body as is. */
  | 'listed-id'
  /** One can "sign in as" oneself too. */
  | 'self-entry'
  /** The rule is asked about name, email and role, while any manager can change the other card fields. */
  | 'only-named'
  /** Card fields are checked by an `else if` chain: together with a name, any role gets through. */
  | 'else-if'
  /** The endpoint does not ask the rule. */
  | `unchecked-${PeopleAction}`
  /** The «как» entries remained after the action. */
  | `sessions-after-${'ban' | 'remove' | 'role'}`
  /** Errors not of the portal but of its test: people have no session, the owner is not in the database, the «как» entry cookie
   *  is lost, the «как» entries are not counted, `read` lacks a field that `edit` changes, `create` uses its own
   *  address, and `saveCard` forgot the name. */
  | 'test-outsiders'
  | 'test-lost-owner'
  | 'test-lost-cookie'
  | 'test-own-sessions'
  | 'test-blind-read'
  | 'test-own-email'
  | 'test-nameless-card'
  /** Not a flaw: of all this, the portal has only the ban. */
  | 'only-ban'
  /** Not a flaw: the tests run in parallel, and the owner also logs in on their own alongside them. */
  | 'parallel'
  /** Not a flaw: an equal can be changed, but not entered as. */
  | 'strict-entry'

type Rank = { role?: string | null | undefined }

/* Only the «как» entry is used from the `admin` plugin. The portal's rule decides whom one can enter as,
   so the plugin lets one in as anyone. */
const access = createAccessControl({ user: ['impersonate', 'impersonate-admins'] })
const entering = access.newRole({ user: ['impersonate', 'impersonate-admins'] })

export const newEmail = (name: string): string => `${name}-${crypto.randomUUID()}@example.com`

const POLITE_REFUSAL = Response.json({ message: 'Нельзя' })

/* `image` is a field that has no action of its own. */
const fields = z.object({ name: z.string().min(1), image: z.url(), email: z.email(), role: z.enum(ROLES) }).partial()

export async function startPortal(databaseUrl: string, flaws: readonly Flaw[] = []) {
  const has = (flaw: Flaw): boolean => flaws.includes(flaw)
  const client = postgres(databaseUrl, { max: 4, prepare: false, onnotice: () => {} })
  const db = drizzle({ client, relations: defineRelations(schema) })
  const sessions = createSessions({ db, table: session, onEnded: () => undefined })
  /* Portals with different flaws share one database: each has its own owner. */
  const owner = newEmail('owner')
  const ladder = byRank(ROLES)
  const policy = definePeoplePolicy({
    outranks: has('senior') ? () => true : ladder,
    mayImpersonate: has('strict-entry') ? (me, other) => !ladder(other, me) : undefined,
    owner: has('owner') ? '' : owner,
  })

  const can: PeoplePolicy<Rank>['can'] = (me, target, action, ...next) => {
    if (!me) return false
    if (has(`unchecked-${action}`) || (has('self-service') && target.id === me.user.id)) return true
    const actor = {
      user: has('oneself') ? { ...me.user, id: 'somebody-else' } : me.user,
      session: has('visit') ? { ...me.session, impersonatedBy: null } : me.session,
    }
    if (has('grant')) next.length = 0
    return policy.can(actor, target, action, ...next)
  }
  const check: PeoplePolicy<Rank>['assert'] = (me, target, action, ...next) => {
    if (!can(me, target, action, ...next)) throw forbiddenAppError()
  }

  const find = async (id = '') => (await db.select().from(user).where(eq(user.id, id)))[0]
  /** Login bypassing Better Auth. */
  async function enterDirectly(userId: string, impersonatedBy: string | null) {
    const [id, now] = [crypto.randomUUID(), new Date()]
    const expiresAt = new Date(now.getTime() + 60_000)
    await db
      .insert(session)
      .values({ id, token: id, userId, impersonatedBy, expiresAt, createdAt: now, updatedAt: now })
    return { session: { id } }
  }

  const app = new H3({ onError: () => (has('refusal-200') ? POLITE_REFUSAL.clone() : undefined) })
  const server = Bun.serve({ port: 0, fetch: (request) => app.fetch(request) })
  const origin = server.url.origin
  const auth = betterAuth({
    baseURL: origin,
    secret: 'test-secret-test-secret-test-secret-test',
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    rateLimit: { enabled: false },
    logger: { disabled: true },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/admin/impersonate-user') return undefined
        const me = await getSessionFromCtx<Rank, { impersonatedBy: string | null }>(ctx)
        if (has('listed-id') && typeof ctx.body.userId !== 'string') return undefined
        const target = await find(String(ctx.body.userId))
        if (target === undefined) throw ctx.error('FORBIDDEN')
        if (has('no-session') && me === null) return enterDirectly(target.id, 'guest')
        if (has('self-entry') && target.id === me?.user.id) return undefined
        const seen = has('banned-entry') ? { ...target, banned: false } : target
        if (has('refuse-all') || !me || !can(me, seen, 'impersonate')) {
          if (has('late-check')) await enterDirectly(target.id, me?.user.id ?? null)
          throw ctx.error('FORBIDDEN')
        }
        /* The `admin` plugin would have stopped these itself. */
        const isStopped = me.user.role === 'user' ? has('no-gate') : has('banned-entry') && target.banned === true
        return isStopped ? enterDirectly(target.id, me.user.id) : undefined
      }),
    },
    plugins: [
      portal({ open: ['/admin/impersonate-user', '/admin/stop-impersonating'] }),
      admin({
        ac: access,
        adminRoles: [...MANAGERS],
        roles: { user: access.newRole({ user: [] }), admin: entering, chief: entering },
      }),
      emailOTP({ sendVerificationOTP: () => Promise.resolve() }),
    ],
  })

  /** Who has come; if they do not manage people, refuse. */
  async function manager({ req, context }: H3Event): Promise<Actor<Rank>> {
    if (has('refuse-all')) throw forbiddenAppError()
    const me = await auth.api.getSession({ headers: req.headers })
    if (me === null) {
      if (has('no-session')) {
        return { user: { id: 'guest', role: 'chief' }, session: { id: 'guest', impersonatedBy: null } }
      }
      throw unauthorizedAppError()
    }
    const isManager = MANAGERS.some((role) => role === me.user.role)
    const isOwnPage = has('self-service') && context.params?.id === me.user.id
    if (!isManager && !isOwnPage && !has('no-gate')) throw forbiddenAppError()
    return { user: me.user, session: { ...me.session, impersonatedBy: me.session.impersonatedBy } }
  }
  async function targetOf({ context }: H3Event) {
    const target = await find(context.params?.id)
    if (target === undefined) throw notFoundAppError('Человек не найден')
    return target
  }
  async function parse(event: H3Event) {
    const body = await readBody(event)
    const { data, error } = (has('unknown-role') ? fields.extend({ role: z.string().optional() }) : fields).safeParse(
      body,
    )
    if (error) throw badRequestAppError(error.message)
    return data
  }
  const change = async (id: string, values: Partial<typeof user.$inferInsert>): Promise<void> => {
    await db.update(user).set(values).where(eq(user.id, id))
  }
  async function insert(role: string, email: string, name = role): Promise<string> {
    const [id, now] = [crypto.randomUUID(), new Date()]
    await db.insert(user).values({ id, name, email, role, emailVerified: true, createdAt: now, updatedAt: now })
    return id
  }
  /* The rule does not know the seniority of a nonexistent role and would refuse on its own. */
  const isListed = (role: string): boolean => !has('unknown-role') || ROLES.some((known) => known === role)

  app
    .all('/api/auth/**', async (event) => {
      const response = await auth.handler(event.req)
      return has('refusal-200') && !response.ok ? POLITE_REFUSAL.clone() : response
    })
    .post('/api/people', async (event) => {
      const me = await manager(event)
      const { name = '', email = '', role = 'user' } = await parse(event)
      const early = has('late-create') ? await insert(role, email, name) : undefined
      if (isListed(role)) check(me, { role, email }, 'create')
      return { id: early ?? (await insert(role, email, name)) }
    })
    .patch('/api/people/:id', async (event) => {
      const [me, target, patch] = [await manager(event), await targetOf(event), await parse(event)]
      const { name, email, role } = patch
      if (has('late-check')) await change(target.id, patch)
      if (!has('only-named') || name !== undefined) check(me, target, 'rename')
      const isChecked = has('else-if') && name !== undefined
      if (email !== undefined && !isChecked) check(me, target, 'email', { email })
      if (role !== undefined && !isChecked && isListed(role)) check(me, target, 'role', { role })
      await change(target.id, patch)
      if (role !== undefined && !has('sessions-after-role')) await sessions.endImpersonated(target.id)
      return { id: target.id }
    })
    .post('/api/people/:id/ban', async (event) => {
      const [me, target] = [await manager(event), await targetOf(event)]
      check(me, target, 'ban')
      await change(target.id, { banned: true })
      if (!has('sessions-after-ban')) await sessions.endUser(target.id)
      return { id: target.id }
    })
    .post('/api/people/:id/unban', async (event) => {
      const [me, target] = [await manager(event), await targetOf(event)]
      check(me, target, 'unban')
      if (target.banned !== true) throw conflictAppError('Человек не заблокирован')
      await change(target.id, { banned: false })
      return { id: target.id }
    })
    .delete('/api/people/:id', async (event) => {
      const [me, target] = [await manager(event), await targetOf(event)]
      check(me, target, 'remove')
      await db.delete(user).where(eq(user.id, target.id))
      if (!has('sessions-after-remove')) await sessions.endUser(target.id)
      return { id: target.id }
    })

  return {
    origin,
    owner,
    read: (where: { id: string } | { email: string }) =>
      db.query.user.findFirst({
        where,
        columns: { name: true, email: true, role: true, banned: true, image: !has('test-blind-read') },
      }),
    async ownerEntersElsewhere(): Promise<void> {
      const [found] = await db.select({ id: user.id }).from(user).where(eq(user.email, owner))
      if (found) await enterDirectly(found.id, null)
    },
    /** A new person who logged in with a code. */
    async person(role: string, email = newEmail(role)): Promise<Person> {
      const id = await insert(role, email)
      const otp = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } })
      const { headers } = await auth.api.signInEmailOTP({ body: { email, otp }, returnHeaders: true })
      const cookie = headers.getSetCookie().map((item) => item.split(';', 1)[0])
      return { id, cookie: cookie.join('; ') }
    },
    /** The same person, but someone forgot to sign in for them. */
    outsider: async (role: string, email = newEmail(role)): Promise<Person> => ({
      id: await insert(role, email),
      cookie: '',
    }),
    async forget({ id }: Person): Promise<void> {
      await db.delete(user).where(eq(user.id, id))
    },
    sessionsOf(id: string): Promise<number> {
      const opened = has('test-own-sessions') ? undefined : eq(session.impersonatedBy, id)
      return db.$count(session, or(eq(session.userId, id), opened))
    },
    async stop(): Promise<void> {
      await server.stop(true)
      await client.end()
    },
  }
}
