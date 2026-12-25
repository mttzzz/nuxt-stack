import { afterAll, describe, expect, test } from 'bun:test'

import { eq } from 'drizzle-orm'

import { CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH } from '../../src/better-auth/index.ts'
import { createSessions } from '../../src/sessions/index.ts'
import { type Auth, createAuth, impersonate, ORIGIN, PASSWORD, read, register, signIn } from './auth.ts'
import { openSessionsDatabase, session, user as users } from './database.ts'
import { serveLive } from './socket.ts'

/* What a real Better Auth exposes: each of its endpoints is called over HTTP by an admin, and the response is
   searched for tokens of sessions the admin is not using. A new endpoint with such tokens gets caught here by itself. */

const database = await openSessionsDatabase(83)
const { client } = database
const open = createAuth(database)
const closed = createAuth(database, { disabledPaths: CLOSED_AUTH_PATHS })

afterAll(async () => {
  await client.end()
})

const call = (auth: Auth, path: string, cookie: string, method: string, body?: object) =>
  auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method,
      headers: { cookie, origin: ORIGIN, ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    }),
  )

/** An admin with two sign-ins of their own and a person with two: `cookie` is what the admin makes requests with. */
async function seed(auth: Auth) {
  await database.clear()
  const boss = await register(database, auth, 'boss', 'admin')
  const ann = await register(database, auth, 'ann')
  const own = await signIn(auth, boss.email)
  const others = [await signIn(auth, boss.email), await signIn(auth, ann.email), await signIn(auth, ann.email)]
  return { boss, ann, own, others }
}

interface Endpoint {
  path: string
  method: string
}

const ENDPOINTS: Endpoint[] = Object.values(open.api).flatMap((endpoint) => {
  const { path, options } = endpoint as { path?: string; options?: { method?: string | string[] } }
  if (path === undefined || options?.method === undefined) return []
  return [options.method].flat().map((method) => ({ path, method }))
})

/** Everything an endpoint may need: the Better Auth schema drops extra keys. */
async function probe(auth: Auth, { path, method }: Endpoint): Promise<{ status: number; leaked: boolean }> {
  const { boss, ann, own, others } = await seed(auth)
  const input = {
    userId: ann.id,
    id: ann.id,
    token: 'unknown-token',
    sessionToken: 'unknown-token',
    email: ann.email,
    newEmail: 'new@example.com',
    password: PASSWORD,
    newPassword: 'password-456',
    currentPassword: PASSWORD,
    name: boss.id,
    role: 'user',
    data: { name: 'renamed' },
    permissions: { user: ['list'] },
    callbackURL: '/',
    otp: '000000',
    type: 'sign-in',
    providerId: 'credential',
    accountId: ann.id,
  }
  const concrete = path.replace(':id', 'credential').replace(':token', 'unknown-token')
  const query =
    method === 'GET' ? `?${new URLSearchParams({ userId: ann.id, id: ann.id, token: 'unknown-token' })}` : ''
  const response = await call(auth, `${concrete}${query}`, own.cookie, method, method === 'GET' ? undefined : input)
  const sent = `${JSON.stringify([...response.headers])}${await response.text()}`
  return { status: response.status, leaked: others.some(({ token }) => sent.includes(token)) }
}

/** Endpoints whose responses contained other sessions' tokens. */
async function leaking(auth: Auth, rest = ENDPOINTS, found: string[] = []): Promise<string[]> {
  const [endpoint, ...next] = rest
  if (endpoint === undefined) return found.toSorted()
  const { leaked } = await probe(auth, endpoint)
  return leaking(auth, next, leaked ? [...found, endpoint.path] : found)
}

/* The revoke endpoints for one's own and another's session take different keys: the Better Auth schema drops the extra one. */
const byToken = (token: string) => ({ token, sessionToken: token })

describe('CLOSED_AUTH_PATHS', () => {
  test('без запрета токены чужих сессий отдают две ручки, с ним — ни одна', async () => {
    expect(await leaking(open)).toEqual(['/admin/list-user-sessions', '/list-sessions'])
    expect(await leaking(closed)).toEqual([])
  })

  test.each(['/revoke-session', '/admin/revoke-user-session'])(
    'отзыв по токену %s: открытая ручка кончает сессию, закрытая — 404, и со слэшем тоже',
    async (path) => {
      const exposed = await seed(open)
      const before = exposed.others[0]!
      expect((await call(open, path, exposed.own.cookie, 'POST', byToken(before.token))).status).toBe(200)
      expect(await read(open, before.cookie)).toBeNull()

      const { own, others } = await seed(closed)
      const victim = others[0]!
      for (const variant of [path, `${path}/`]) {
        expect((await call(closed, variant, own.cookie, 'POST', byToken(victim.token))).status).toBe(404)
      }
      expect(await read(closed, victim.cookie)).not.toBeNull()
    },
  )

  test('/update-user: открытая ручка пишет в карточку любой адрес картинки, закрытая — 404, и карточка цела', async () => {
    const image = 'https://files.example.com/contracts/1.pdf'
    const imageOf = async (id: string) =>
      (await database.db.select({ image: users.image }).from(users).where(eq(users.id, id)))[0]?.image

    const exposed = await seed(open)
    expect((await call(open, '/update-user', exposed.own.cookie, 'POST', { image })).status).toBe(200)
    expect(await imageOf(exposed.boss.id)).toBe(image)

    const { boss, own } = await seed(closed)
    expect((await call(closed, '/update-user', own.cookie, 'POST', { image })).status).toBe(404)
    expect(await imageOf(boss.id)).toBeNull()
  })

  /* The list comes from the plugin itself: a new endpoint of it with no decision about it turns the test red. */
  test('у плагина admin снаружи остаётся только вход «как» и выход из него', async () => {
    const admin = new Set(ENDPOINTS.map(({ path }) => path).filter((path) => path.startsWith('/admin/')))
    const left = [...admin].filter((path) => !CLOSED_AUTH_PATHS.includes(path))
    expect(left.toSorted()).toEqual(['/admin/impersonate-user', '/admin/stop-impersonating'])
    expect(CLOSED_AUTH_PATHS.filter((path) => path.startsWith('/admin/') && !admin.has(path))).toEqual([])
  })

  test('/admin/ban-user: открытая блокирует другого администратора мимо правил проекта, закрытая — 404', async () => {
    const isBanned = async (id: string) =>
      (await database.db.select({ banned: users.banned }).from(users).where(eq(users.id, id)))[0]?.banned === true
    const ban = async (auth: Auth) => {
      const { own } = await seed(auth)
      const chief = await register(database, auth, 'chief', 'admin')
      const { status } = await call(auth, '/admin/ban-user', own.cookie, 'POST', { userId: chief.id })
      return [status, await isBanned(chief.id)]
    }

    expect(await ban(open)).toEqual([200, true])
    expect(await ban(closed)).toEqual([404, false])
  })

  test('/revoke-sessions: открытая и из входа «как» гасит человеку все устройства мимо `assertOwnVisit`, закрытая — 404', async () => {
    const wipe = async (auth: Auth) => {
      const { ann, own, others } = await seed(auth)
      const asAnn = await impersonate(auth, own.cookie, ann.id)
      const { status } = await call(auth, '/revoke-sessions', asAnn.cookie, 'POST', {})
      const devices = others.slice(1).map(async ({ cookie }) => (await read(auth, cookie)) !== null)
      return [status, ...(await Promise.all(devices))]
    }

    expect(await wipe(open)).toEqual([200, false, false])
    expect(await wipe(closed)).toEqual([404, true, true])
  })

  test('/revoke-other-sessions остаётся старым вкладкам и закрывается своей константой', async () => {
    const before = await seed(closed)
    expect((await call(closed, REVOKE_OTHER_SESSIONS_PATH, before.own.cookie, 'POST', {})).status).toBe(200)

    const strict = createAuth(database, { disabledPaths: [...CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH] })
    const after = await seed(strict)
    expect((await call(strict, REVOKE_OTHER_SESSIONS_PATH, after.own.cookie, 'POST', {})).status).toBe(404)
  })
})

/* What the README promises about Better Auth caches: there, a deleted row is not yet the end of the session. */
describe('отозванная сессия у Better Auth', () => {
  const sessions = createSessions({ db: database.db, table: session, onEnded: () => {} })

  test('в cookie-кеше живёт до его срока, и только мимо кеша её нет', async () => {
    const cached = createAuth(database, { session: { cookieCache: { enabled: true, maxAge: 60 } } })
    await database.clear()
    const ann = await register(database, cached, 'ann')
    const { headers } = await cached.api.signInEmail({
      body: { email: ann.email, password: PASSWORD },
      returnHeaders: true,
    })
    const cookie = headers
      .getSetCookie()
      .map((header) => header.split(';')[0])
      .join('; ')
    const current = await read(cached, cookie)

    await sessions.revoke({ id: ann.id }, current!.session, current!.session.id)

    expect(await read(cached, cookie)).not.toBeNull()
    const fresh = await cached.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true } })
    expect(fresh).toBeNull()
  })

  test('по кешу открывает и новый сокет: не пускает только проверка строки в authorize', async () => {
    const cached = createAuth(database, { session: { cookieCache: { enabled: true, maxAge: 60 } } })
    await database.clear()
    const ann = await register(database, cached, 'ann')
    const revoked = await signIn(cached, ann.email)
    const kept = await signIn(cached, ann.email)
    await sessions.revoke({ id: ann.id }, kept, revoked.id)

    const trusting = serveLive(cached, ({ user }) => ({ channels: [`user:${user.id}`] }))
    expect(await trusting.connect(revoked.cookie).opened).toBe(true)
    await trusting.stop()

    /* As in docs/live.md and docs/sessions.md. */
    const checking = serveLive(cached, async ({ user, session: current }) => {
      const [row] = await database.db.select({ id: session.id }).from(session).where(eq(session.id, current.id))
      return row !== undefined && { channels: [`user:${user.id}`] }
    })
    expect(await checking.connect(revoked.cookie).opened).toBe(false)
    expect(await checking.connect(kept.cookie).opened).toBe(true)
    await checking.stop()
  })

  test('в secondaryStorage живёт дальше: пакет удаляет только строку', async () => {
    const stored = new Map<string, string>()
    const secondary = createAuth(database, {
      session: { storeSessionInDatabase: true },
      secondaryStorage: {
        get: (key) => Promise.resolve(stored.get(key) ?? null),
        set: (key, value) => {
          stored.set(key, value)
          return Promise.resolve()
        },
        delete: (key) => {
          stored.delete(key)
          return Promise.resolve()
        },
        getAndDelete: (key) => {
          const value = stored.get(key) ?? null
          stored.delete(key)
          return Promise.resolve(value)
        },
        increment: (key) => {
          const next = Number(stored.get(key) ?? 0) + 1
          stored.set(key, String(next))
          return Promise.resolve(next)
        },
      },
    })
    await database.clear()
    const ann = await register(database, secondary, 'ann')
    const own = await signIn(secondary, ann.email)

    await sessions.revoke({ id: ann.id }, own, own.id)

    expect(await read(secondary, own.cookie)).not.toBeNull()
  })
})
