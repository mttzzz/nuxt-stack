import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { H3 } from 'nitro/h3'
import postgres from 'postgres'

import {
  defineAuthenticatedEventHandler,
  defineSessionPlugin,
  type RequestSession,
} from '../../src/access/server/index.ts'
import { assertOwnVisit, createSessions, type CurrentSession, type EndedSessions } from '../../src/sessions/index.ts'
import { until } from '../jobs/until.ts'
import { cookiesAfter, createAuth, impersonate, type Person, read, register, signIn, type SignedIn } from './auth.ts'
import { openSessionsDatabase, plainSession, session, uuidSession } from './database.ts'
import { serveLive, type SocketServer } from './socket.ts'

/* Real Postgres and Better Auth: "the session has ended" means that the next read by Better Auth itself does not find it. */

const database = await openSessionsDatabase(82)
const { client, db } = database
const auth = createAuth(database)

const ended: EndedSessions[] = []
const options = { db, table: session, onEnded: (event: EndedSessions) => ended.push(event) }
const sessions = createSessions(options)
const shown = createSessions({ ...options, showImpersonated: true })

let root: Person
let boss: Person
let ann: Person
let bob: Person

beforeEach(async () => {
  await database.clear()
  ended.length = 0
  root = await register(database, auth, 'root', 'admin')
  boss = await register(database, auth, 'boss', 'admin')
  ann = await register(database, auth, 'ann')
  bob = await register(database, auth, 'bob')
})

afterAll(async () => {
  await client.end()
})

const alive = async ({ cookie }: SignedIn): Promise<boolean> => (await read(auth, cookie)) !== null

const row = ({ id, token }: SignedIn, userId: string) => ({ id, token, userId })

const ids = (event: EndedSessions | undefined) => new Set(event?.sessions.map(({ id }) => id))

/* The age of a sign-in is set explicitly: consecutive sign-ins differ by milliseconds. */
const aged = async (email: string, minutes: number): Promise<SignedIn> => {
  const opened = await signIn(auth, email)
  await client`update "session" set created_at = now() - ${minutes} * interval '1 minute' where id = ${opened.id}`
  return opened
}

describe('list', () => {
  test('только свои действующие, свежие первыми, без токенов и с колонками проекта', async () => {
    const phone = await signIn(auth, ann.email)
    const laptop = await signIn(auth, ann.email)
    const stale = await signIn(auth, ann.email)
    const other = await signIn(auth, bob.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
    await client`update "session" set expires_at = now() - interval '1 second' where id = ${stale.id}`
    await client`update "session" set country = 'BY' where id = ${laptop.id}`

    /* This is what `event.context.session` looks like in the `/access` wrappers. */
    const current: RequestSession = { id: phone.id, token: phone.token, impersonatedBy: null }
    const list = await sessions.list({ id: ann.id }, current)

    expect(list.map((item) => [item.id, item.current])).toEqual([
      [laptop.id, false],
      [phone.id, true],
    ])
    const country: string | null | undefined = list[0]?.country
    expect(country).toBe('BY')
    // @ts-expect-error -- the type has no token either
    expect(list[0]?.token).toBeUndefined()
    const sent = JSON.stringify(list)
    for (const { token } of [phone, laptop, stale, other, asAnn]) expect(sent).not.toContain(token)
  })

  test('входы «как» видны, только если проект так решил, и помечены вошедшим', async () => {
    const own = await signIn(auth, ann.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)

    const list = await shown.list({ id: ann.id }, own)

    expect(list.map(({ id, impersonatedBy }) => ({ id, impersonatedBy }))).toEqual([
      { id: asAnn.id, impersonatedBy: boss.id },
      { id: own.id, impersonatedBy: null },
    ])
  })
})

describe('revoke', () => {
  test('кончает одну сессию, остальные работают; токен достаётся только серверу', async () => {
    const phone = await signIn(auth, ann.email)
    const laptop = await signIn(auth, ann.email)

    await sessions.revoke({ id: ann.id }, phone, laptop.id)

    expect(await alive(laptop)).toBe(false)
    expect(await alive(phone)).toBe(true)
    expect(ended).toEqual([{ userId: ann.id, sessions: [row(laptop, ann.id)] }])
  })

  test('onEnded зовётся, когда сессии уже нет: переподключившийся сокет её не получит', async () => {
    const phone = await signIn(auth, ann.email)
    const laptop = await signIn(auth, ann.email)
    const seen: boolean[] = []
    const watching = createSessions({
      db,
      table: session,
      onEnded: async () => {
        seen.push(await alive(laptop))
      },
    })

    await watching.revoke({ id: ann.id }, phone, laptop.id)

    expect(seen).toEqual([false])
  })

  test('не вышло кончить вход «как» — своя сессия тоже остаётся, и отзыв можно повторить', async () => {
    const own = await signIn(auth, boss.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
    await client.unsafe(`
      create or replace function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$;
      create trigger refuse before delete on "session" for each row when (old.impersonated_by is not null) execute function refuse()`)

    try {
      await expect(sessions.revoke({ id: boss.id }, own, own.id)).rejects.toThrow()
    } finally {
      await client`drop trigger refuse on "session"`
    }

    expect(await Promise.all([own, asAnn].map(alive))).toEqual([true, true])
    expect(ended).toEqual([])
  })

  test('чужой id, скрытый вход «как» и несуществующий — 404, и ничего не кончается', async () => {
    const own = await signIn(auth, ann.email)
    const other = await signIn(auth, bob.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)

    await Promise.all(
      [other.id, asAnn.id, 'no-such-session', 'nul\u0000byte'].map((id) =>
        expect(sessions.revoke({ id: ann.id }, own, id)).rejects.toMatchObject({
          status: 404,
          data: { code: 'NOT_FOUND' },
        }),
      ),
    )

    expect(await Promise.all([own, other, asAnn].map(alive))).toEqual([true, true, true])
    expect(ended).toEqual([])
  })

  test('негодный id при ключе uuid — 404, а не ошибка базы', async () => {
    const keyed = createSessions({ ...options, table: uuidSession })
    const current = { id: crypto.randomUUID() }
    await db.insert(uuidSession).values({
      id: current.id,
      userId: ann.id,
      token: 'uuid-token',
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    await expect(keyed.revoke({ id: ann.id }, current, 'not-a-uuid')).rejects.toMatchObject({
      status: 404,
      data: { code: 'NOT_FOUND' },
    })
  })

  test('показанный вход «как» отзывается', async () => {
    const own = await signIn(auth, ann.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)

    await shown.revoke({ id: ann.id }, own, asAnn.id)

    expect(await alive(asAnn)).toBe(false)
  })

  test('два отзыва разом: один успех, один 404 и один onEnded', async () => {
    const phone = await signIn(auth, ann.email)
    const laptop = await signIn(auth, ann.email)
    /* The row is locked until both revocations block on it: otherwise the second would start after the first,
       and there would be no race. */
    const holder = postgres(database.url, { max: 2, onnotice: () => {} })
    const locked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const holding = holder.begin(async (tx) => {
      await tx`select 1 from "session" where id = ${laptop.id} for update`
      locked.resolve()
      await release.promise
    })
    await locked.promise

    const both = Promise.allSettled([
      sessions.revoke({ id: ann.id }, phone, laptop.id),
      sessions.revoke({ id: ann.id }, phone, laptop.id),
    ])
    await until('оба отзыва ждут строку', async () => {
      const waiting = await holder`
        select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
      return waiting.length === 2 ? true : undefined
    }).finally(release.resolve)
    await holding
    await holder.end()

    const results = await both
    expect(results.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected'])
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({ reason: { status: 404 } })
    expect(ended).toEqual([{ userId: ann.id, sessions: [row(laptop, ann.id)] }])
  })
})

describe('вход «как», открытый человеком', () => {
  test('плагин admin связывает его только с вошедшим, а с его сессией — лишь cookie браузера', async () => {
    const own = await signIn(auth, boss.email)
    const asAnn = await impersonate(auth, own.cookie, ann.id)

    const [stored] = await client`select * from "session" where id = ${asAnn.id}`

    expect(stored).toMatchObject({ user_id: ann.id, impersonated_by: boss.id })
    expect(Object.values(stored ?? {})).not.toContain(own.id)
    expect(Object.values(stored ?? {})).not.toContain(own.token)
    expect(asAnn.cookie).toContain('admin_session=')
  })

  test('отзыв своей сессии кончает и его', async () => {
    const desktop = await signIn(auth, boss.email)
    const phone = await signIn(auth, boss.email)
    const annsOwn = await signIn(auth, ann.email)
    const asAnn = await impersonate(auth, desktop.cookie, ann.id)

    await sessions.revoke({ id: boss.id }, desktop, desktop.id)

    expect(await alive(asAnn)).toBe(false)
    expect(await alive(phone)).toBe(true)
    expect(await alive(annsOwn)).toBe(true)
    expect(ended).toHaveLength(1)
    expect(ended[0]?.sessions).toEqual([row(desktop, boss.id), row(asAnn, ann.id)])
  })

  test('«выйти на других устройствах» кончает чужие сессии и входы «как», свою и скрытый вход к себе — нет', async () => {
    const current = await signIn(auth, boss.email)
    const laptop = await signIn(auth, boss.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
    const rootAsBoss = await signIn(auth, boss.email)
    await client`update "session" set impersonated_by = ${root.id} where id = ${rootAsBoss.id}`
    const stranger = await signIn(auth, bob.email)

    await sessions.revokeOthers({ id: boss.id }, current)

    expect(await Promise.all([current, rootAsBoss, stranger].map(alive))).toEqual([true, true, true])
    expect(await Promise.all([laptop, asAnn].map(alive))).toEqual([false, false])
    expect(ended).toHaveLength(1)
  })

  test('нечего отзывать — onEnded не зовётся', async () => {
    const current = await signIn(auth, ann.email)

    await sessions.revokeOthers({ id: ann.id }, current)

    expect(await alive(current)).toBe(true)
    expect(ended).toEqual([])
  })
})

/* With `cookieCache`, an ended session passes the endpoint wrapper for up to 5 more minutes: Better Auth
   itself queries the database in such endpoints. */
describe('завершённая сессия из cookie-кеша', () => {
  const refusal = { status: 401, data: { code: 'UNAUTHORIZED' } }

  test('не кончает живые: 401, как у ручки самого Better Auth', async () => {
    const cached = createAuth(database, { session: { cookieCache: { enabled: true, maxAge: 60 } } })
    const home = await signIn(cached, ann.email)
    const stolen = await signIn(cached, ann.email)
    await sessions.revoke({ id: ann.id }, home, stolen.id)
    ended.length = 0

    expect(await alive(home)).toBe(true)
    const seen = await read(cached, stolen.cookie)
    expect(seen?.session.id).toBe(stolen.id)
    const own = cached.api.revokeOtherSessions({ headers: new Headers({ cookie: stolen.cookie }) })
    await expect(own).rejects.toMatchObject({ statusCode: 401 })

    await expect(sessions.revokeOthers({ id: ann.id }, stolen)).rejects.toMatchObject(refusal)
    await expect(sessions.revoke({ id: ann.id }, stolen, home.id)).rejects.toMatchObject(refusal)

    expect(await alive(home)).toBe(true)
    expect(ended).toEqual([])
  })

  test('просроченная и чужая вызывающая — тоже 401', async () => {
    const home = await signIn(auth, ann.email)
    const stale = await signIn(auth, ann.email)
    const stranger = await signIn(auth, bob.email)
    await client`update "session" set expires_at = now() - interval '1 second' where id = ${stale.id}`

    for (const current of [stale, stranger]) {
      await expect(sessions.revokeOthers({ id: ann.id }, current)).rejects.toMatchObject(refusal)
    }

    expect(await alive(home)).toBe(true)
  })
})

describe('из входа «как» чужим личным не распоряжаются', () => {
  test.each([
    ['revoke', async (current: CurrentSession, own: SignedIn) => sessions.revoke({ id: ann.id }, current, own.id)],
    ['revokeOthers', async (current: CurrentSession) => sessions.revokeOthers({ id: ann.id }, current)],
    ['ручка имени или фото', async (current: CurrentSession) => assertOwnVisit(current)],
  ])('%s — 403 словами, устройства человека на месте', async (_, act) => {
    const own = await signIn(auth, ann.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
    const current = { ...asAnn, ...(await read(auth, asAnn.cookie))?.session }

    await expect(act(current, own)).rejects.toMatchObject({
      status: 403,
      message: 'Вы вошли как этот человек: имя, фото и устройства меняет только он сам',
    })

    expect(await Promise.all([own, asAnn].map(alive))).toEqual([true, true])
    expect(ended).toEqual([])
  })

  test('своя сессия, с плагином admin и без него, проходит', () => {
    for (const own of [{ impersonatedBy: null }, { impersonatedBy: undefined }, {}]) {
      expect(() => assertOwnVisit(own)).not.toThrow()
    }
  })
})

describe('конец пользователя', () => {
  test('заблокированный админ теряет и вход под чужим именем: сам Better Auth его оставляет', async () => {
    const chief = await signIn(auth, root.email)
    const own = await signIn(auth, boss.email)
    const annsOwn = await signIn(auth, ann.email)
    const asAnn = await impersonate(auth, own.cookie, ann.id)

    await auth.api.banUser({ body: { userId: boss.id }, headers: new Headers({ cookie: chief.cookie }) })
    expect(await alive(asAnn)).toBe(true)
    await sessions.endUser(boss.id)

    expect(await alive(asAnn)).toBe(false)
    expect(await alive(annsOwn)).toBe(true)
    expect(await alive(chief)).toBe(true)
    expect(ended).toEqual([{ userId: boss.id, sessions: [row(asAnn, ann.id)] }])
  })

  test('из хука user.update.after бан называет все сессии: ручка их ещё не стёрла', async () => {
    const hooked = createAuth(database, {
      databaseHooks: {
        user: {
          update: {
            after: async (user) => {
              if (user.banned === true) await sessions.endUser(user.id)
            },
          },
        },
      },
    })
    const headers = new Headers({ cookie: (await signIn(hooked, root.email)).cookie })
    const byBan = await signIn(hooked, ann.email)
    const byUpdate = await signIn(hooked, bob.email)

    await hooked.api.banUser({ body: { userId: ann.id }, headers })
    await hooked.api.adminUpdateUser({ body: { userId: bob.id, data: { banned: true } }, headers })

    expect(ended).toEqual([
      { userId: ann.id, sessions: [row(byBan, ann.id)] },
      { userId: bob.id, sessions: [row(byUpdate, bob.id)] },
    ])
    expect(await Promise.all([byBan, byUpdate].map(alive))).toEqual([false, false])
  })

  test('кончает свои сессии, входы к себе и открытые собой', async () => {
    const own = await signIn(auth, boss.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
    const toBoss = await signIn(auth, boss.email)
    await client`update "session" set impersonated_by = ${root.id} where id = ${toBoss.id}`

    await sessions.endUser(boss.id)

    expect(await Promise.all([own, asAnn, toBoss].map(alive))).toEqual([false, false, false])
    expect(ids(ended[0]).has(toBoss.id)).toBe(true)
  })

  test('нечего удалять — onEnded всё равно зовётся: каскад уже всё снёс, а сокет сидит', async () => {
    await sessions.endUser(ann.id)

    expect(ended).toEqual([{ userId: ann.id, sessions: [] }])
  })

  test('смена роли: свои сессии остаются, входы «как» кончаются', async () => {
    const own = await signIn(auth, boss.email)
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)

    await sessions.endImpersonated(boss.id)
    await sessions.endImpersonated(boss.id)

    expect(await alive(asAnn)).toBe(false)
    expect(await alive(own)).toBe(true)
    expect(ended).toEqual([
      { userId: boss.id, sessions: [row(asAnn, ann.id)] },
      { userId: boss.id, sessions: [] },
    ])
  })
})

describe('без плагина admin: колонки impersonatedBy в таблице нет', () => {
  const plain = createSessions({ db, table: plainSession, onEnded: (event) => ended.push(event) })
  const insert = (id: string, userId: string, minutes: number) =>
    db.insert(plainSession).values({
      id,
      userId,
      token: `token-${id}`,
      expiresAt: new Date(Date.now() + 3_600_000),
      createdAt: new Date(Date.now() - minutes * 60_000),
      updatedAt: new Date(Date.now() - minutes * 60_000),
    })
  const left = async () => {
    const rows = await db.select({ id: plainSession.id }).from(plainSession).orderBy(plainSession.id)
    return rows.map(({ id }) => id)
  }

  beforeEach(async () => {
    await insert('a1', 'ann', 0)
    await insert('a2', 'ann', 10)
    await insert('a3', 'ann', 20)
    await insert('b1', 'bob', 0)
  })

  test('список, отзыв одной и остальных — только свои', async () => {
    const list = await plain.list({ id: 'ann' }, { id: 'a1' })
    expect(list.map(({ id, current }) => [id, current])).toEqual([
      ['a1', true],
      ['a2', false],
      ['a3', false],
    ])
    await plain.revoke({ id: 'ann' }, { id: 'a1' }, 'a3')
    expect(await left()).toEqual(['a1', 'a2', 'b1'])
    await plain.revokeOthers({ id: 'ann' }, { id: 'a1' })
    expect(await left()).toEqual(['a1', 'b1'])
    expect(ended.map((event) => event.sessions.map(({ id }) => id))).toEqual([['a3'], ['a2']])
  })

  test('потолок, смена роли и конец пользователя чужих строк не трогают', async () => {
    await plain.evictOldest('ann', 2)
    expect(await left()).toEqual(['a1', 'a2', 'b1'])
    await plain.endImpersonated('ann')
    expect(await left()).toEqual(['a1', 'a2', 'b1'])
    expect(ended.at(-1)).toEqual({ userId: 'ann', sessions: [] })
    await plain.endUser('ann')
    expect(await left()).toEqual(['b1'])
  })
})

describe('запоздавший запрос', () => {
  test('с cookie оконченного входа «как» — 401 без Set-Cookie: вернувшийся администратор остаётся вошедшим', async () => {
    defineSessionPlugin({ read: (headers) => auth.api.getSession({ headers, returnHeaders: true }) })()
    const app = new H3({ silent: true }).get(
      '/api/items',
      defineAuthenticatedEventHandler(() => ({ ok: true })),
    )
    const own = await signIn(auth, boss.email)
    const asAnn = await impersonate(auth, own.cookie, ann.id)
    const stopped = await auth.api.stopImpersonating({
      headers: new Headers({ cookie: asAnn.cookie }),
      returnHeaders: true,
    })
    const browser = cookiesAfter(stopped.headers, asAnn.cookie)

    const late = await app.request('/api/items', { headers: { cookie: asAnn.cookie } })

    expect(late.status).toBe(401)
    expect(late.headers.getSetCookie()).toEqual([])
    const after = await read(auth, cookiesAfter(late.headers, browser))
    expect(after?.user.id).toBe(boss.id)
  })
})

/* Recipes from docs/sessions.md: what closes the sockets when the package deletes the rows and when Better Auth itself does. */
describe('сокеты', () => {
  let server: SocketServer | undefined

  afterEach(async () => {
    await server?.stop()
  })

  const serve = (served: ReturnType<typeof createAuth> = auth): SocketServer => {
    server = serveLive(served, ({ user, session: current }) => ({
      channels: [`user:${user.id}`, `session:${current.id}`],
    }))
    return server
  }

  test('banUser сам стирает строки, и endUser их не называет: сокет заблокированного закрывает его канал', async () => {
    const { live, connect } = serve()
    const chief = await signIn(auth, root.email)
    const victim = await signIn(auth, ann.email)
    const tab = connect(victim.cookie)
    expect(await tab.opened).toBe(true)
    const closing = createSessions({
      db,
      table: session,
      onEnded: ({ userId, sessions: rows }) => {
        for (const { id } of rows) live.close(`session:${id}`, { code: 4401 })
        live.close(`user:${userId}`, { code: 4000 })
      },
    })

    await auth.api.banUser({ body: { userId: ann.id }, headers: new Headers({ cookie: chief.cookie }) })
    await closing.endUser(ann.id)

    expect(live.size()).toBe(0)
    expect(await tab.closed).toBe(4000)
    expect(await connect(victim.cookie).opened).toBe(false)
  })

  test('выход и бан идут мимо onEnded: их сокеты закрывает хук session.delete.after', async () => {
    const hooked = createAuth(database, {
      databaseHooks: {
        session: {
          delete: {
            after: ({ id }) => {
              server?.live.close(`session:${id}`, { code: 4401 })
              return Promise.resolve()
            },
          },
        },
      },
    })
    const { live, connect } = serve(hooked)
    const chief = await signIn(hooked, root.email)
    const leaving = await signIn(hooked, ann.email)
    const banned = await signIn(hooked, bob.email)
    const tabs = [connect(leaving.cookie), connect(banned.cookie)]
    expect(await Promise.all(tabs.map((tab) => tab.opened))).toEqual([true, true])

    await hooked.api.signOut({ headers: new Headers({ cookie: leaving.cookie }) })
    await hooked.api.banUser({ body: { userId: bob.id }, headers: new Headers({ cookie: chief.cookie }) })

    expect(live.size()).toBe(0)
    expect(await Promise.all(tabs.map((tab) => tab.closed))).toEqual([4401, 4401])
  })
})

describe('evictOldest', () => {
  test('остаются самые новые; просроченный и вход «как» не считаются и не трогаются', async () => {
    const oldest = await aged(ann.email, 40)
    const older = await aged(ann.email, 30)
    const newer = await aged(ann.email, 20)
    const newest = await aged(ann.email, 10)
    const expired = await aged(ann.email, 5)
    await client`update "session" set expires_at = now() - interval '1 second' where id = ${expired.id}`
    const asAnn = await impersonate(auth, (await signIn(auth, boss.email)).cookie, ann.id)
    await client`update "session" set created_at = now() - interval '1 hour' where id = ${asAnn.id}`

    await sessions.evictOldest(ann.id, 2)

    expect(await Promise.all([oldest, older, newer, newest, asAnn].map(alive))).toEqual([
      false,
      false,
      true,
      true,
      true,
    ])
    expect(ended).toHaveLength(1)
    expect(ids(ended[0])).toEqual(new Set([oldest.id, older.id]))
    const [kept] = await client<Array<{ count: string }>>`select count(*) from "session" where id = ${expired.id}`
    expect(kept?.count).toBe('1')
  })

  test('в пределах потолка ничего не кончается и onEnded не зовётся', async () => {
    const phone = await signIn(auth, ann.email)
    const laptop = await signIn(auth, ann.email)

    await sessions.evictOldest(ann.id, 2)

    expect(await Promise.all([phone, laptop].map(alive))).toEqual([true, true])
    expect(ended).toEqual([])
  })

  test('вход на новом устройстве не выкидывает администратора из входа «как»', async () => {
    const desktop = await aged(boss.email, 30)
    const asAnn = await impersonate(auth, desktop.cookie, ann.id)
    await aged(boss.email, 10)

    await sessions.evictOldest(boss.id, 1)

    expect(await alive(desktop)).toBe(false)
    expect(ids(ended[0])).toEqual(new Set([desktop.id]))
    const [kept] = await client<Array<{ count: string }>>`select count(*) from "session" where id = ${asAnn.id}`
    expect(kept?.count).toBe('1')
  })

  test('из хука Better Auth на новую сессию держит потолок', async () => {
    const limited = createAuth(database, {
      databaseHooks: { session: { create: { after: ({ userId }) => sessions.evictOldest(userId, 2) } } },
    })
    const first = await signIn(limited, ann.email)
    const second = await signIn(limited, ann.email)
    const third = await signIn(limited, ann.email)

    expect(await Promise.all([first, second, third].map(alive))).toEqual([false, true, true])
    expect(ids(ended[0])).toEqual(new Set([first.id]))
  })
})
