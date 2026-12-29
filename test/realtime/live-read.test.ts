import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'

import { eq, inArray, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import { H3 } from 'nitro/h3'
import { z } from 'zod'

import { defineAbility, permission } from '../../src/access/index.ts'
import {
  authorize,
  defineAuthenticatedEventHandler,
  defineSessionPlugin,
  type SessionRead,
} from '../../src/access/server/index.ts'
import { listRead } from '../../src/lists/index.ts'
import { createPostgresClient } from '../../src/postgres/client.ts'
import { STATE_HEADER } from '../../src/realtime/headers.ts'
import { JOIN_HEADER, type Push, REREAD_HEADER } from '../../src/realtime/protocol.ts'
import { defineLiveRead, idIn, nameIn } from '../../src/realtime/read/index.ts'
import { hear, startPushes, stopPushes } from '../../src/realtime/read/push.ts'
import { startStats } from '../../src/realtime/stats.ts'
import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { openTestDatabase } from '../jobs/database.ts'
import { startFakeGate } from './server-gate.ts'

/* Live reads on a real h3 and a real Postgres: what each of many who ask at once gets, and what it costs. */

const rows = pgTable('rows', { id: integer().primaryKey(), team: text().notNull(), n: integer().notNull() })
const marks = pgTable('marks', { person: text().notNull(), row: integer().notNull() })

/* Of a portal that keeps no rows in the memory of its pods. */
let catchingUpMs = 0
await mock.module('#nuxt-stack/realtime/project', () => ({ default: { caughtUp: () => Bun.sleep(catchingUpMs) } }))
const { default: turns } = await import('../../src/realtime/runtime/turns.ts')

const database = await openTestDatabase(177)
const client = createPostgresClient({ applicationName: 'live-read', url: database.url })
const db = drizzle({ client })
await database.client`drop table if exists rows, marks`
await database.client`create table rows (id int primary key, team text not null, n int not null)`
await database.client`create table marks (person text not null, row int not null)`
afterAll(async () => {
  await Promise.all([client.end(), database.client.end()])
})

interface Person {
  id: string
  team: string
  permissions: string[]
}
/** Whose cookie it is: a session ends when its line is deleted. */
const people = new Map<string, Person>()
let together = 0
let alone = 0
const responseOf = (headers: Headers): SessionRead['response'] => {
  const user = people.get(headers.get('x-user') ?? '')
  return user ? { user: { ...user }, session: { id: `s-${user.id}`, token: user.id } } : null
}
const setReader = (isTogether: boolean) =>
  defineSessionPlugin({
    async read(headers) {
      alone += 1
      await Bun.sleep(1)
      return { headers: new Headers({ 'set-cookie': 'session=renewed' }), response: responseOf(headers) }
    },
    ...(isTogether && {
      async readMany(all: readonly Headers[]) {
        together += 1
        await Bun.sleep(1)
        return all.map(responseOf)
      },
    }),
  })()

beforeEach(async () => {
  setReader(true)
  people.clear()
  for (const [id, team] of [
    ['anna', 'north'],
    ['boris', 'north'],
    ['vera', 'south'],
  ] as const)
    people.set(id, { id, team, permissions: ['view'] })
  await database.client`truncate rows, marks`
  await database.client`insert into rows values (1, 'north', 10), (2, 'north', 20), (3, 'south', 30)`
  await database.client`insert into marks values ('anna', 1), ('boris', 2), ('vera', 3)`
  together = 0
  alone = 0
})

const view = permission('view')
const teamOf = (user: object) => `group/${(user as Person).team}` as const

let paths = 0
/** An app with the line of the marks before it, as in a build. Each endpoint has an address of its own: the pace remembers. */
function serve(handler: Parameters<H3['get']>[1], suffix = '') {
  paths += 1
  const path = `/api/live-${String(paths)}`
  const app = new H3({ silent: true }).use(turns).get(path + suffix, handler)
  return async (user: string, { isCaused = true, query = '', state = '', join = '' } = {}) => {
    const response = await app.fetch(
      new Request(`http://app.example.com${path}${query}`, {
        headers: {
          'x-user': user,
          ...(isCaused && { [REREAD_HEADER]: '1' }),
          ...(state && { [STATE_HEADER]: state }),
          ...(join && { [JOIN_HEADER]: join }),
        },
      }),
    )
    return {
      status: response.status,
      body: JSON.parse((await response.text()) || '{}') as never as Record<string, unknown>,
      response,
    }
  }
}

/** Runs of the shared part, each held until it is let go, if the test asks for it. */
function counted() {
  const runs: string[] = []
  const holds: PromiseWithResolvers<void>[] = []
  let isHeld = false
  return {
    runs,
    hold() {
      isHeld = true
    },
    letGo() {
      isHeld = false
      for (const one of holds.splice(0)) one.resolve()
    },
    async pass(name: string) {
      runs.push(name)
      if (!isHeld) return
      const one = Promise.withResolvers<void>()
      holds.push(one)
      await one.promise
    },
  }
}
const started = async (runs: readonly unknown[], n: number) => {
  while (runs.length < n) await Bun.sleep(2)
}

describe('many who ask at once', () => {
  const make = () => {
    const gate = counted()
    let statements = 0
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        scope: ({ user }) => teamOf(user),
        async read({ scope, db: tx }) {
          await gate.pass(scope)
          return {
            rows: await tx
              .select()
              .from(rows)
              .where(eq(rows.team, nameIn(scope)))
              .orderBy(rows.id),
          }
        },
        async own({ people: asked, db: tx }) {
          statements += 1
          const found = await tx
            .select()
            .from(marks)
            .where(
              inArray(
                marks.person,
                asked.map(({ id }) => id),
              ),
            )
          const mine = Map.groupBy(found, ({ person }) => person)
          return ({ id }) => ({ unread: (mine.get(id) ?? []).map(({ row }) => row) })
        },
      }),
    )
    return { ...gate, ask, statements: () => statements }
  }

  test('share a run by scope, get their own personal part, and their sessions are one reading before and one after', async () => {
    const { ask, runs, statements } = make()
    people.set('new', { id: 'new', team: 'north', permissions: ['view'] })
    const names = Array.from({ length: 200 }, (_, index) => ['anna', 'boris', 'vera', 'new'][index % 4]!)
    const answers = await Promise.all(names.map((name) => ask(name)))
    expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200]))
    const north = [
      { id: 1, team: 'north', n: 10 },
      { id: 2, team: 'north', n: 20 },
    ]
    expect(answers.slice(0, 4).map(({ body }) => body)).toEqual([
      { rows: north, unread: [1] },
      { rows: north, unread: [2] },
      { rows: [{ id: 3, team: 'south', n: 30 }], unread: [3] },
      { rows: north, unread: [] },
    ])
    expect(runs.toSorted()).toEqual(['group/north', 'group/south'])
    expect(statements()).toBe(2)
    expect(together).toBeLessThanOrEqual(5)
    expect(alone).toBe(0)
  })

  test('a tab that names its state gets what has changed, in the shared part and in its own', async () => {
    const { ask } = make()
    await database.client`insert into rows select g, 'north', g from generate_series(100, 140) g`
    const [, name] = (await ask('anna', { state: 'none' })).response.headers.get(STATE_HEADER)!.split(' ')
    const same = await ask('anna', { state: name! })
    expect([same.status, same.response.headers.get(STATE_HEADER)]).toEqual([204, `same ${name!}`])
    expect(same.response.headers.get('server-timing')).toMatch(/run;dur=.*rest;dur=/u)

    await database.client`update rows set n = 7 where id = 120`
    await database.client`insert into marks values ('anna', 120)`
    const { body } = await ask('anna', { state: name! })
    expect(body).toMatchObject({
      from: name,
      changed: [
        ['rows', { rows: [{ id: 120, team: 'north', n: 7 }] }],
        ['unread', { value: [1, 120] }],
      ],
    })
    /* Another person's state is another one, and gives the whole. */
    expect((await ask('boris', { state: 'none' })).response.headers.get(STATE_HEADER)).toStartWith('whole ')
  })

  test('nobody gets an answer older than the question, whatever is written meanwhile', async () => {
    const { ask } = make()
    let written = 100
    const writing = (async () => {
      for (; written < 160; written += 1) {
        await database.client`update rows set n = ${written} where id = 1`
        await Bun.sleep(3)
      }
    })()
    const stale: string[] = []
    const read = async (name: string) => {
      for (let turn = 0; turn < 6; turn += 1) {
        const known = written - 1
        const { body } = await ask(name)
        const [first] = body.rows as { n: number }[]
        if (known >= 100 && first!.n < known) stale.push(`${String(first!.n)} of ${String(known)}`)
      }
    }
    await Promise.all([...Array.from({ length: 30 }, (_, index) => read(index % 2 ? 'anna' : 'boris')), writing])
    expect(stale).toEqual([])
  })

  test('a click does not wait for the crowd', async () => {
    const { ask, runs, hold, letGo } = make()
    hold()
    const crowd = ask('anna')
    await started(runs, 1)
    letGo()
    hold()
    const more = Promise.all([ask('anna'), ask('boris')])
    /* The next run of the crowd is a tenth of a second away. */
    letGo()
    const at = performance.now()
    expect((await ask('boris', { isCaused: false })).body.unread).toEqual([2])
    expect(performance.now() - at).toBeLessThan(60)
    await Promise.all([crowd, more])
  })
})

describe('rights', () => {
  test('one who may not is refused, a guest too, whether caused by a mark or not', async () => {
    const ask = serve(defineLiveRead({ db, access: view, read: async () => ({ ok: true }) }))
    people.get('boris')!.permissions = []
    const all = await Promise.all(
      [true, false].flatMap((isCaused) => ['anna', 'boris', 'nobody'].map((name) => ask(name, { isCaused }))),
    )
    expect(all.map(({ status }) => status)).toEqual([200, 403, 401, 200, 403, 401])
  })

  test('lost while waiting: the session, the permission, and what the scope lets see', async () => {
    const gate = counted()
    const seeTeam = defineAbility((user, team: string) => (user as unknown as Person).team === team, 'Не ваша группа')
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        query: z.object({ team: z.string() }),
        scope({ user, query }) {
          authorize({ context: { user } }, seeTeam, query.team)
          return 'all'
        },
        async read({ query, db: tx }) {
          await gate.pass(query.team)
          return { rows: await tx.select().from(rows).where(eq(rows.team, query.team)) }
        },
      }),
    )
    for (const id of ['ended', 'moved', 'stays', 'stripped'])
      people.set(id, { id, team: 'north', permissions: ['view'] })
    gate.hold()
    const waiting = Promise.all(
      ['anna', 'ended', 'moved', 'stays', 'stripped'].map((name) => ask(name, { query: '?team=north' })),
    )
    await started(gate.runs, 1)
    people.delete('ended')
    people.get('moved')!.team = 'south'
    people.get('stripped')!.permissions = []
    gate.letGo()
    const answers = await waiting
    expect(answers.map(({ status }) => status)).toEqual([200, 401, 403, 200, 403])
    expect(answers.filter(({ body }) => 'rows' in body)).toHaveLength(2)
  })

  test('another scope by the end of the wait: the answer is of the new one', async () => {
    const gate = counted()
    const ask = serve(
      defineLiveRead({
        db,
        access: 'signed-in',
        scope: ({ user }) => teamOf(user),
        async read({ scope }) {
          await gate.pass(scope)
          return { scope }
        },
      }),
    )
    gate.hold()
    const waiting = ask('anna')
    await started(gate.runs, 1)
    people.get('anna')!.team = 'south'
    gate.letGo()
    expect((await waiting).body).toEqual({ scope: 'group/south' })
  })

  test('without a common reading of sessions they are read one by one, three at once, and the answers are right', async () => {
    let running = 0
    let peak = 0
    defineSessionPlugin({
      async read(headers) {
        running += 1
        peak = Math.max(peak, running)
        await Bun.sleep(2)
        running -= 1
        return { headers: new Headers(), response: responseOf(headers) }
      },
    })()
    const ask = serve(defineLiveRead({ db, access: view, read: async ({ scope }) => ({ scope }) }))
    const answers = await Promise.all(Array.from({ length: 20 }, () => ask('anna')))
    expect(answers.map(({ body }) => body)).toEqual(answers.map(() => ({ scope: 'user/anna' })))
    expect(peak).toBe(3)
  })
})

describe('a run', () => {
  test('is one snapshot', async () => {
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        async read({ db: tx }) {
          const before = await tx.$count(rows)
          await database.client`insert into rows values (4, 'north', 40)`
          return { before, after: await tx.$count(rows) }
        },
      }),
    )
    expect((await ask('anna')).body).toEqual({ before: 3, after: 3 })
  })

  test('has a deadline in the database too', async () => {
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        read: async ({ db: tx }) => ({
          limits: [...(await tx.execute(sql`select current_setting('statement_timeout') as one`))],
        }),
      }),
    )
    expect((await ask('anna')).body).toEqual({ limits: [{ one: '30s' }] })
    expect([...(await db.execute(sql`select current_setting('statement_timeout') as one`))]).toEqual([{ one: '0' }])
  })

  test('that writes says where, and that the write has to leave', async () => {
    const said: unknown[] = []
    const app = new H3({ onError: (error) => void said.push(error.cause) }).get(
      '/api/writes',
      defineLiveRead({
        db,
        access: view,
        async read({ db: tx }) {
          await tx.insert(rows).values({ id: 9, team: 'x', n: 1 })
          return {}
        },
      }),
    )
    const response = await app.fetch(
      new Request('http://app.example.com/api/writes?a=1', { headers: { 'x-user': 'anna' } }),
    )
    expect(response.status).toBe(500)
    expect(String(said[0])).toContain('/api/writes: чтение для всех сразу пишет в базу')
  })

  test('that fails leaves the next one alone', async () => {
    let turn = 0
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        async read({ db: tx }) {
          turn += 1
          if (turn === 1) await tx.execute(sql`select 1 / 0`)
          return { turn }
        },
      }),
    )
    expect(await ask('anna')).toMatchObject({ status: 500 })
    expect(await ask('anna')).toMatchObject({ status: 200, body: { turn: 2 } })
  })
})

describe('parameters', () => {
  test('of the address and of the path are parsed, are a part of the key, and are refused in words', async () => {
    const gate = counted()
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        query: z.object({ id: z.coerce.number(), more: z.coerce.number().default(0) }),
        scope: () => 'all',
        async read({ query }) {
          await gate.pass(JSON.stringify(query))
          return query
        },
      }),
      '/:id',
    )
    const answers = await Promise.all(['/7', '/7', '/8', '/7?more=1'].map((query) => ask('anna', { query })))
    expect(answers.map(({ body }) => body)).toEqual([
      { id: 7, more: 0 },
      { id: 7, more: 0 },
      { id: 8, more: 0 },
      { id: 7, more: 1 },
    ])
    expect(gate.runs).toHaveLength(3)
    expect(await ask('anna', { query: '/x' })).toMatchObject({ status: 400, body: { data: { code: 'BAD_REQUEST' } } })
  })

  test.each([true, false])(
    'are nobody’s business who may not read: a click, a mark and a pass for the pushes, sessions read together: %p',
    async (isTogether) => {
      setReader(isTogether)
      people.get('boris')!.permissions = []
      let scopes = 0
      const ask = serve(
        defineLiveRead({
          db,
          access: view,
          query: z.object({ team: z.string() }),
          scope({ user }) {
            scopes += 1
            return teamOf(user)
          },
          pushedOn: ['rows'],
          read: async () => ({ rows: [] }),
        }),
      )
      for (const how of [{ isCaused: false }, {}, { join: '~query/group/north/12345678-x' }]) {
        const [allowed, stranger, guest] = await Promise.all(['anna', 'boris', 'nobody'].map((name) => ask(name, how)))
        expect([allowed!.status, stranger!.status, guest!.status]).toEqual([400, 403, 401])
        expect(JSON.stringify(allowed!.body)).toContain('issues')
        expect(JSON.stringify([stranger!.body, guest!.body])).not.toContain('issues')
      }
      expect(scopes).toBe(0)
    },
  )

  test('a list of the package needs the same options', async () => {
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        scope: ({ user }) => teamOf(user),
        ...listRead<typeof db>()({
          id: rows.id,
          sort: { id: { column: rows.id } },
          defaultSort: { sortBy: 'id', sortOrder: 'asc' },
          filters: z.object({ min: z.coerce.number().optional() }),
          limit: 1,
          scope: ({ circle }) => eq(rows.team, nameIn(circle)),
          async fetch({ columns, where, countWhere, orderBy, take, withTotal, filters, db: tx }) {
            const min = filters.min === undefined ? undefined : sql`${rows.n} >= ${filters.min}`
            return {
              rows: await tx
                .select({ ...columns, id: rows.id, n: rows.n })
                .from(rows)
                .where(where(min))
                .orderBy(...orderBy)
                .limit(take),
              ...(withTotal && { totalItems: await tx.$count(rows, countWhere(min)) }),
            }
          },
        }),
      }),
    )
    const first = await ask('anna')
    expect(first.body).toMatchObject({ data: [{ id: 1, n: 10 }], totalItems: 2, nextCursor: expect.any(String) })
    const next = await ask('boris', { query: `?cursor=${String(first.body.nextCursor)}` })
    expect(next.body).toMatchObject({ data: [{ id: 2, n: 20 }], nextCursor: null })
    expect((await ask('vera', { query: '?min=31' })).body).toMatchObject({ data: [], totalItems: 0 })
    expect(await ask('anna', { query: '?limit=x' })).toMatchObject({ status: 400 })
  })
})

test('the name in a circle, and the id in a name that is made of more', () => {
  expect([nameIn('user/17'), nameIn('group/office-7'), idIn('group/office-7', 'group/office-')]).toEqual([
    '17',
    'office-7',
    '7',
  ])
  expect(() => idIn('group/staff', 'group/office-')).toThrow('group/staff')
})

describe('lists of one’s own', () => {
  test('a hundred of them are one statement, and each gets his', async () => {
    const asked: number[] = []
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        async readMany({ scopes, db: tx }) {
          asked.push(scopes.length)
          const found = await tx
            .select()
            .from(marks)
            .where(inArray(marks.person, scopes.map(nameIn)))
          const mine = Map.groupBy(found, ({ person }) => person)
          return new Map(scopes.map((scope) => [scope, { rows: mine.get(nameIn(scope))?.map(({ row }) => row) ?? [] }]))
        },
      }),
    )
    for (let index = 0; index < 250; index += 1)
      people.set(`p${String(index)}`, { id: `p${String(index)}`, team: 'x', permissions: ['view'] })
    await database.client`insert into marks select 'p' || g, g from generate_series(0, 249) g`
    const answers = await Promise.all(Array.from({ length: 250 }, (_, index) => ask(`p${String(index)}`)))
    expect(answers.map(({ body }) => body)).toEqual(answers.map((_, index) => ({ rows: [index] })))
    expect(asked).toEqual([100, 100, 50])
  })

  test('one it has not answered for is an error, not another one’s answer', async () => {
    const ask = serve(
      defineLiveRead({ db, access: view, readMany: async () => new Map([['user/anna', { ok: true }]]) }),
    )
    expect(await ask('anna')).toMatchObject({ status: 200, body: { ok: true } })
    expect(await ask('boris')).toMatchObject({ status: 500 })
  })
})

test('three who wait for a run do not hold the places it waits for itself', async () => {
  const gate = Promise.withResolvers<void>()
  const app = new H3({ silent: true })
    .use(turns)
    .get(
      '/api/slow',
      defineAuthenticatedEventHandler(async () => {
        await gate.promise
        return { slow: true }
      }),
    )
    .get('/api/live', defineLiveRead({ db, access: view, read: async () => ({ live: true }) }))
  const ask = async (path: string) =>
    app.fetch(new Request(`http://app.example.com${path}`, { headers: { 'x-user': 'anna', [REREAD_HEADER]: '1' } }))
  expect((await ask('/api/live')).status).toBe(200)
  const line = Array.from({ length: 5 }, () => ask('/api/slow'))
  await Bun.sleep(10)
  const live = Promise.all(Array.from({ length: 50 }, () => ask('/api/live')))
  await Bun.sleep(50)
  gate.resolve()
  expect((await live).map(({ status }) => status)).toEqual(Array.from({ length: 50 }, () => 200))
  await Promise.all(line)
})

describe('the three places', () => {
  const HELD_MS = 30_000
  const holds: PromiseWithResolvers<void>[] = []
  afterEach(() => {
    for (const one of holds.splice(0)) one.resolve()
  })
  const hang = () => {
    const one = Promise.withResolvers<void>()
    holds.push(one)
    return one.promise.then(() => ({}))
  }
  const app = new H3({ silent: true })
    .use(turns)
    .all('/api/open', hang)
    .get(
      '/api/hangs/:id',
      defineAuthenticatedEventHandler(({ context }) => (context.params!.id === 'well' ? {} : hang())),
    )
    .get(
      '/api/list',
      defineAuthenticatedEventHandler(() => ({ ok: true })),
    )
  const ask = async (path: string, user = 'anna', init: RequestInit = {}) =>
    app.fetch(
      new Request(`http://app.example.com${path}`, { ...init, headers: { 'x-user': user, [REREAD_HEADER]: '1' } }),
    )
  /** Answered within a moment, or what it still waits for. */
  const quickly = async (user = 'anna') =>
    Promise.race([ask('/api/list', user).then(({ status }) => status), Bun.sleep(200).then(() => 'waits')])
  const three = (path: string, user?: string, init?: RequestInit) => {
    const from = holds.length
    for (let index = 0; index < 3; index += 1) void ask(path, user, init)
    return started(
      {
        get length() {
          return holds.length - from
        },
      } as never,
      3,
    )
  }

  test.each([true, false])(
    'are not for a request that is no read, nor for a guest; sessions read together: %p',
    async (isTogether) => {
      setReader(isTogether)
      await three('/api/open', 'anna', { method: 'POST' })
      await three('/api/open', 'nobody')
      expect(await quickly()).toBe(200)
      /* Whoever is signed in does hold them. */
      await three('/api/open')
      expect(await quickly()).toBe('waits')
    },
  )

  test('are free as soon as those who had them have gone', async () => {
    const gone = new AbortController()
    await three('/api/open', 'anna', { signal: gone.signal })
    const next = quickly()
    await Bun.sleep(20)
    gone.abort()
    expect(await next).toBe(200)
  })

  test('are taken back from a handler that hangs, the log says so once, and its route has one of them until it answers', async () => {
    const real = globalThis.setTimeout
    const warnings = spyOn(createLogger('realtime'), 'warn').mockImplementation(() => {})
    const shorter = spyOn(globalThis, 'setTimeout').mockImplementation(((
      work: () => void,
      ms?: number,
      ...rest: unknown[]
    ) => real(work, ms === HELD_MS ? 100 : ms, ...rest)) as never)
    await three('/api/hangs/1')
    expect(await quickly()).toBe(200)
    expect(warnings.mock.calls).toEqual([[expect.stringContaining('/api/hangs/:id'), { route: '/api/hangs/:id' }]])

    shorter.mockRestore()
    const from = holds.length
    for (const id of ['2', '3', '4']) void ask(`/api/hangs/${id}`)
    await Bun.sleep(30)
    expect(holds.length - from).toBe(1)
    expect(await quickly()).toBe(200)
    expect(warnings).toHaveBeenCalledTimes(1)
    warnings.mockRestore()
    /* The three end, one after another, and the route is as good as any. */
    while (holds.length > 0) {
      for (const one of holds.splice(0)) one.resolve()
      await Bun.sleep(20)
    }
    await three('/api/hangs/5')
  })

  test('are waited for with a session known before; after a long wait it is read again', async () => {
    /* All are asked about in one go, and then the first three have the places. */
    const all = three('/api/open')
    const ended = ask('/api/list', 'boris')
    const lives = ask('/api/list', 'vera')
    await all
    expect(together).toBeLessThanOrEqual(2)
    await Bun.sleep(1_100)
    people.delete('boris')
    for (const one of holds.splice(0)) one.resolve()
    expect((await ended).status).toBe(401)
    expect((await lives).status).toBe(200)
    /* Without a wait nobody is asked about twice, and for a shared run once before it and once after. */
    alone = 0
    together = 0
    expect(await quickly()).toBe(200)
    expect([alone, together]).toEqual([0, 1])
    await serve(defineLiveRead({ db, access: view, read: async () => ({}) }))('anna')
    expect([alone, together]).toEqual([0, 3])
  })
})

test('the sessions of those who wait take a place in the line as any read of marks does', async () => {
  const gate = Promise.withResolvers<void>()
  const slow = serve(
    defineAuthenticatedEventHandler(async () => {
      await gate.promise
      return {}
    }),
  )
  const ask = serve(defineLiveRead({ db, access: view, read: async ({ scope }) => ({ scope }) }))
  const three = Array.from({ length: 3 }, () => slow('anna'))
  await Bun.sleep(20)
  together = 0
  /* It has come past the line that these three fill, as a run does. */
  const app = new H3({ silent: true }).get('/api/past', defineLiveRead({ db, access: view, read: async () => ({}) }))
  const past = app.fetch(
    new Request('http://app.example.com/api/past', { headers: { 'x-user': 'anna', [REREAD_HEADER]: '1' } }),
  )
  await Bun.sleep(50)
  expect(together).toBe(0)
  gate.resolve()
  expect((await past).status).toBe(200)
  expect(together).toBe(2)
  await Promise.all(three)
  /* More of them than places, each with a run of its own. */
  const all = await Promise.all(['anna', 'boris', 'vera', 'anna', 'boris', 'vera'].map((name) => ask(name)))
  expect(all.map(({ status }) => status)).toEqual(all.map(() => 200))
})

test('under a stream of changes the runs rest, and a tab that reads for itself gets a state that the pushes go on from', async () => {
  const names = Array.from({ length: 12 }, (_, id) => `n${String(id)}`)
  for (const id of names) people.set(id, { id, team: 'north', permissions: ['view'] })
  const sent: Push[] = []
  startPushes({
    isWatched: () => true,
    async deliver(messages) {
      for (const { frame } of messages) sent.push((frame as { d: Push }).d)
    },
    call: async () => ({ is: 'silent', why: 'test' }) as never,
  })
  let runs = 0
  const ask = serve(
    defineLiveRead({
      db,
      access: view,
      scope: ({ user }) => teamOf(user),
      pushedOn: ['rows'],
      async read({ scope, db: tx }) {
        runs += 1
        const team = eq(rows.team, nameIn(scope))
        return { rows: await tx.select().from(rows).where(team).orderBy(rows.id) }
      },
    }),
  )
  const stateNow = async (name: string) =>
    (await ask(name, { state: 'none' })).response.headers.get(STATE_HEADER)!.split(' ')[1]!
  await Promise.all(names.map(stateNow))
  await stateNow('n0')
  await Bun.sleep(150)

  runs = 0
  const read: Promise<string>[] = []
  const startedAt = performance.now()
  for (let n = 1; n <= 40; n += 1) {
    await database.client`update rows set n = ${1000 + n} where id = 1`
    hear([{ to: ['group/north'], frame: { t: 'rows' } }])
    if (n % 7 === 0) read.push(stateNow(names[n % 12]!))
    await Bun.sleep(20)
  }
  const states = await Promise.all(read)
  await Bun.sleep(250)
  /* A hundred ms apart. */
  expect(runs).toBeLessThanOrEqual((performance.now() - startedAt) / 100 + 1)
  const pushed = new Set(sent.map(({ to }) => to))
  expect(states.filter((state) => !pushed.has(state))).toEqual([])
  expect(sent.at(-1)!.to).toBe(await stateNow('n1'))
  await stopPushes()
})

test('the scope of a pushed query does not see the parameters: the channel would not refuse what it refuses', async () => {
  const read = async () => ({ rows: [] })
  const query = z.object({ team: z.string() })
  const careless = serve(
    defineLiveRead({
      db,
      access: view,
      query,
      scope: ({ query: { team } }) => `group/${team}`,
      pushedOn: ['rows'],
      read,
    }),
  )
  expect((await careless('anna', { query: '?team=north' })).status).toBe(500)
  const right = serve(
    defineLiveRead({ db, access: view, query, scope: ({ user }) => teamOf(user), pushedOn: ['rows'], read }),
  )
  expect((await right('anna', { query: '?team=north' })).status).toBe(200)
})

describe('what is told of it', () => {
  /** The sums of what happens while `work` runs. */
  async function said(work: () => Promise<unknown>): Promise<Record<string, number[]>> {
    const gate = startFakeGate()
    const stop = startStats({ url: gate.url, key: 'k' })
    try {
      await work()
      await stop()
    } finally {
      await gate.stop()
    }
    return Object.fromEntries(gate.requests.flatMap(({ body }) => body.sums))
  }

  test('forty reads and two runs: the work is counted once a run, and each read says how long it waited for it', async () => {
    const ask = serve(
      defineLiveRead({
        db,
        access: view,
        scope: ({ user }) => teamOf(user),
        async read({ db: tx }) {
          await tx.execute(sql`select pg_sleep(0.1)`)
          return { ok: true }
        },
      }),
      '/:id',
    )
    const sums = await said(async () => {
      const first = ask('anna', { query: '/17' })
      await Bun.sleep(50)
      await Promise.all([first, ...Array.from({ length: 39 }, () => ask('anna', { query: '/17' }))])
    })
    const [route = ''] = Object.keys(sums).flatMap(
      (key) => /^runs (?<route>\/api\/live-\d+\/:id)$/u.exec(key)?.[1] ?? [],
    )
    expect(sums[`reads ${route} unknown`]).toEqual([40])
    expect(sums[`runs ${route}`]).toEqual([2])
    expect(sums[`run_seconds ${route}`]![0]).toBeWithin(0.2, 0.4)
    expect(sums[`run_database_seconds ${route}`]![0]).toBeWithin(0.19, 0.4)
    const [waited = 0, ...counts] = sums['line_wait run']!
    expect(counts.reduce((sum, each) => sum + each, 0)).toBe(40)
    /* The first runs at once, the others wait for the end of its run and for the pace after it. */
    expect(waited).toBeGreaterThan(39 * 0.05)
    expect(sums['runs sessions']![0]).toBeWithin(2, 12)
    expect(sums['line_busy_seconds usual']![0]).toBeWithin(0.2, 0.45)
  })

  test('what a read waits for the memory of the pod is a part of its wait', async () => {
    const ask = serve(defineAuthenticatedEventHandler(() => ({ ok: true })))
    catchingUpMs = 200
    const sums = await said(() => ask('anna'))
    catchingUpMs = 0
    const [waited = 0, ...counts] = sums['line_wait usual']!
    expect(waited).toBeWithin(0.19, 0.3)
    /* Its session, and then itself. */
    expect(counts.reduce((sum, each) => sum + each, 0)).toBe(2)
  })

  test('the same, a difference, the whole and a state nobody knows, with what was sent and what was spared', async () => {
    let title = 'a'.repeat(50)
    const make = () => ({
      rows: Array.from({ length: 40 }, (_, id) => ({ id, title: id === 3 ? title : 'x'.repeat(50) })),
    })
    const ask = serve(defineLiveRead({ db, access: view, scope: ({ user }) => teamOf(user), read: async () => make() }))
    const length = JSON.stringify(make().rows).length
    const sums = await said(async () => {
      const read = async (state: string, isCaused = true) => {
        const { response } = await ask('anna', { state, isCaused })
        const [way = '', name = ''] = response.headers.get(STATE_HEADER)!.split(' ')
        return { way, name }
      }
      const { name } = await read('none')
      expect((await read(name)).way).toBe('same')
      title = 'b'.repeat(50)
      expect((await read(name)).way).toBe('difference')
      expect((await read('somebody-else')).way).toBe('whole')
      expect((await read('none', false)).way).toBe('whole')
    })
    /* Four of them were caused by a message; the last one is a click, and only its answer counts. */
    const reads = Object.entries(sums).flatMap(([key, [n]]) =>
      key.startsWith('reads ') ? [`${key.split(' ')[2]!} ${String(n)}`] : [],
    )
    expect(reads.toSorted()).toEqual(['new 2', 'same 1', 'unknown 1'])
    expect([
      sums['answers same'],
      sums['answers difference'],
      sums['answers whole'],
      sums['answers forgotten'],
    ]).toEqual([[1], [1], [2], [1]])
    const [sent, spared] = ['sent', 'spared'].map((part) => sums[`answer_length ${part}`]![0]! / length)
    /* Three whole ones and a row; one whole one and one without a row are spared. */
    expect(sent!).toBeWithin(2.95, 3.15)
    expect(spared!).toBeWithin(1.85, 2.02)
  })
})
