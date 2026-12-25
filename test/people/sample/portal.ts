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

/* МАЛЕНЬКИЙ ПОРТАЛ по docs/people.md: H3, Postgres, Better Auth. `flaws` — что в нём забыли. */

export const ROLES = ['user', 'admin', 'chief'] as const
export const MANAGERS = ['admin', 'chief'] as const

export type Flaw =
  /** Отказывает всем и во всём. */
  | 'refuse-all'
  /** Отказывает словами, но с кодом 200. */
  | 'refusal-200'
  /** Сначала пишет, потом отказывает. */
  | 'late-check'
  | 'late-create'
  /** Не спрашивает, вошёл ли человек, и управляет ли он людьми. */
  | 'no-session'
  | 'no-gate'
  /** Свою запись человек правит той же ручкой, и правил на неё нет. */
  | 'self-service'
  /** Чего не видит правило: старшинства, владельца, «себя», настоящего человека под входом «как», новой роли. */
  | 'senior'
  | 'owner'
  | 'oneself'
  | 'visit'
  | 'grant'
  /** Роль из запроса не сверена со списком. */
  | 'unknown-role'
  /** Вход «как» написан сам и о блокировке не знает. */
  | 'banned-entry'
  /** Человека для входа «как» ищут по `userId` из тела как есть. */
  | 'listed-id'
  /** Войти «как» можно и под собой. */
  | 'self-entry'
  /** Правило спрашивают об имени, почте и роли, а прочие поля карточки меняет любой управляющий. */
  | 'only-named'
  /** Поля карточки проверяют цепочкой `else if`: вместе с именем проходит любая роль. */
  | 'else-if'
  /** Ручка правило не спрашивает. */
  | `unchecked-${PeopleAction}`
  /** После действия входы «как» остались. */
  | `sessions-after-${'ban' | 'remove' | 'role'}`
  /** Ошибки не портала, а его теста: люди без сессии, владельца нет в базе, cookie входа «как» потеряна, входы «как» не сосчитаны, в `read` нет
   *  поля, которое меняет `edit`, `create` берёт свой адрес, а `saveCard` забыла имя. */
  | 'test-outsiders'
  | 'test-lost-owner'
  | 'test-lost-cookie'
  | 'test-own-sessions'
  | 'test-blind-read'
  | 'test-own-email'
  | 'test-nameless-card'
  /** Не поломка: из всего этого у портала есть одна блокировка. */
  | 'only-ban'
  /** Не поломка: тесты идут разом, а владелец рядом с ними входит и сам. */
  | 'parallel'
  /** Не поломка: равного менять можно, а войти под ним — нет. */
  | 'strict-entry'

type Rank = { role?: string | null | undefined }

/* У плагина `admin` взят только вход «как». Под кем можно войти, решает правило портала, поэтому плагин пускает под любого. */
const access = createAccessControl({ user: ['impersonate', 'impersonate-admins'] })
const entering = access.newRole({ user: ['impersonate', 'impersonate-admins'] })

export const newEmail = (name: string): string => `${name}-${crypto.randomUUID()}@example.com`

const POLITE_REFUSAL = Response.json({ message: 'Нельзя' })

/* `image` — поле, у которого своего действия нет. */
const fields = z.object({ name: z.string().min(1), image: z.url(), email: z.email(), role: z.enum(ROLES) }).partial()

export async function startPortal(databaseUrl: string, flaws: readonly Flaw[] = []) {
  const has = (flaw: Flaw): boolean => flaws.includes(flaw)
  const client = postgres(databaseUrl, { max: 4, prepare: false, onnotice: () => {} })
  const db = drizzle({ client, relations: defineRelations(schema) })
  const sessions = createSessions({ db, table: session, onEnded: () => undefined })
  /* Порталы разных поломок делят одну базу: владелец у каждого свой. */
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
  /** Вход мимо Better Auth. */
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
        /* Этих плагин `admin` остановил бы сам. */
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

  /** Кто пришёл; не управляет людьми — отказ. */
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
  /* Старшинство роли, которой нет, правило не знает и отказало бы само. */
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
    /** Новый человек, вошедший по коду. */
    async person(role: string, email = newEmail(role)): Promise<Person> {
      const id = await insert(role, email)
      const otp = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } })
      const { headers } = await auth.api.signInEmailOTP({ body: { email, otp }, returnHeaders: true })
      const cookie = headers.getSetCookie().map((item) => item.split(';', 1)[0])
      return { id, cookie: cookie.join('; ') }
    },
    /** Тот же человек, но войти за него забыли. */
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
