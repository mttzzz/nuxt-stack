import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from 'bun:test'
import { join } from 'node:path'

import { sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import {
  type Changes,
  type ChangesMessage,
  createChanges,
  defineTables,
  type Tables,
  watch,
  watchOf,
} from '../../src/realtime/changes/index.ts'
import { type Fate, type LogRow, mergeChanges } from '../../src/realtime/changes/merge.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { startStats } from '../../src/realtime/stats.ts'
import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { claims, createTables, members, tables } from './changes-tables.ts'
import { startFakeGate } from './server-gate.ts'

const long = pgTable('long', { id: text('id').primaryKey() })
const partners = pgTable('partners', { id: integer('id').primaryKey(), office: text('office').notNull() })

/* The pods that read the log: real Postgres, real transactions at once. The gate is an array. */

setDefaultTimeout(60_000)

let database: TestDatabase
let neighbour: TestDatabase
const pods: { changes: Changes; client: postgres.Sql }[] = []
let doomed: Bun.Subprocess<'ignore', 'pipe', 'inherit'> | undefined
let told: ChangesMessage[] = []
let queries = 0
/* Of all pods, one after another. */
const kinds: ('short' | 'whole')[] = []

type Publish = (messages: readonly ChangesMessage[]) => Promise<readonly Fate[]>
const take: Publish = async (messages) => {
  await Bun.sleep(3)
  told.push(...messages.map(({ to, frame }) => ({ to, frame })))
  return messages.map(() => 'told')
}

/** `before`: runs before each statement of the reader outside of a pass. */
function pod(publish: Publish | null = take, list: Tables = tables, before?: () => Promise<unknown>): Changes {
  const client = postgres(database.url, {
    max: 3,
    prepare: false,
    onnotice: () => {},
    debug: (_, query) => {
      queries += 1
      kinds.push(query.includes('json_agg') ? 'whole' : 'short')
    },
  })
  const db = drizzle({ client })
  if (before) {
    const execute = db.execute.bind(db)
    db.execute = ((query: Parameters<typeof execute>[0]) => before().then(() => execute(query))) as never
  }
  const changes = createChanges({ tables: list, db, publish: publish ?? undefined })
  pods.push({ changes, client })
  changes.start()
  return changes
}

const idsTold = (): string[] =>
  told.flatMap(({ to, frame }) =>
    to.some((circle) => circle.startsWith('group/')) && 'd' in frame ? (frame.d as { ids: string[] }).ids : [],
  )
const hears = (count: number): Promise<true> =>
  until(`${String(count)} messages`, async () => (told.length >= count ? true : undefined))

/* A write of another program: the pods are not woken by it. */
let other: Bun.SQL

beforeAll(async () => {
  database = await openTestDatabase(172)
  neighbour = await openTestDatabase(173)
  other = new Bun.SQL(database.url, { max: 20, prepare: false })
})
afterAll(() => Promise.all([database.client.end(), neighbour.client.end(), other.end()]))
beforeEach(async () => {
  await createTables(database)
  await realtimeSchema({ tables }).run(database.client, () => {})
  told = []
})
afterEach(async () => {
  doomed?.kill('SIGKILL')
  await Promise.all(pods.splice(0).map(({ changes, client }) => changes.stop().then(() => client.end())))
})

describe('nothing is lost, nothing is invented', () => {
  test('a row that moved is told to both circles, and the record itself once', async () => {
    await other`insert into claims (id, partner_id) values (17, 7)`
    pod()
    await hears(1)
    expect(told).toEqual([
      {
        to: ['item/claims/17', 'group/partner-7'],
        frame: { t: 'claims', d: { ids: ['17'], at: expect.stringMatching(/^[\d/]+:\d+$/u) } },
      },
    ])
    told = []
    await other`update claims set partner_id = 8`
    await hears(1)
    expect(told).toHaveLength(1)
    expect(told[0]?.frame).toMatchObject({ t: 'claims', d: { ids: ['17'] } })
    expect(told[0]?.to.toSorted()).toEqual(['group/partner-7', 'group/partner-8', 'item/claims/17'])
  })

  test('a child is told to the owner of its parent, with an id of its own; so many of one pass give the ids up', async () => {
    const list = defineTables({
      ...tables,
      members: watchOf(
        members,
        'groupId',
        watch(long, ['id'], ({ id }) => [`group/${id}`]),
      ),
      claims: watchOf(
        claims,
        'partnerId',
        watch(partners, ['id', 'office'], ({ office }) => [`group/${office}`]),
      ),
    })
    await database.client`drop table if exists long, partners`
    await database.client`create table long (id text primary key)`
    await database.client`create table partners (id int primary key, office text not null)`
    await database.client`insert into partners values (7, 'north'), (8, 'south')`
    await realtimeSchema({ tables: list }).run(database.client, () => {})
    const heard: (readonly string[] | undefined)[] = []
    const changes = pod(take, list)
    changes.onRows('claims', (ids) => heard.push(ids))
    await changes.caughtUp()
    heard.length = 0
    await other`insert into claims (id, partner_id) values (17, 7)`
    await hears(1)
    expect(told).toEqual([{ to: ['group/north'], frame: { t: 'claims', d: { ids: ['17'], at: expect.any(String) } } }])
    expect(heard).toContainEqual(['17'])
    told = []
    await other.begin(async (tx) => {
      await tx`create function many() returns void language plpgsql as $$ begin
        for i in 1001..3100 loop
          insert into claims (id, partner_id) values (i, 7 + i % 2);
        end loop; end $$`
      await tx`select many()`
      await tx`drop function many()`
    })
    await hears(1)
    expect(told).toHaveLength(1)
    expect(told[0]!.to.toSorted()).toEqual(['group/north', 'group/south'])
    expect(told[0]!.frame).toEqual({ t: 'claims', d: { at: expect.any(String) } })
    await database.client`drop table long, partners`
  })

  test('the days of a row travel with it; too many values of one pass give them up with the ids, and are still told to their circles', async () => {
    const list = defineTables({
      ...tables,
      claims: watch(claims, ['id', 'partnerId'], (row) => [`group/partner-${row.partnerId}`], { days: 'syncedAt' }),
    })
    await realtimeSchema({ tables: list }).run(database.client, () => {})
    const day = (date: string): number => Date.parse(date) / 86_400_000
    await other`insert into claims (id, partner_id, synced_at) values (17, 7, '2026-12-10 12:00Z')`
    pod(take, list)
    await hears(1)
    expect(told[0]).toMatchObject({
      to: ['group/partner-7'],
      frame: { t: 'claims', d: { ids: ['17'], days: [day('2026-12-09'), day('2026-12-11')] } },
    })
    told = []
    await other.begin(async (tx) => {
      await tx`create function many() returns void language plpgsql as $$ begin
        for i in 1001..3100 loop
          insert into claims (id, partner_id, synced_at) values (i, i % 40, '2026-01-01'::timestamptz + i * interval '1 day');
        end loop; end $$`
      await tx`select many()`
      await tx`drop function many()`
    })
    await hears(1)
    expect(told).toHaveLength(1)
    expect(told[0]!.to).toHaveLength(40)
    expect(told[0]!.frame).toEqual({ t: 'claims', d: { at: expect.any(String) } })
  })

  test('a transaction that commits late is told after it, a rolled back one never; a long one of another database holds nobody', async () => {
    pod()
    const isFree = Promise.withResolvers<void>()
    const open = Promise.withResolvers<void>()
    const foreign = neighbour.client.begin(async (tx) => {
      await tx`select pg_current_xact_id()`
      open.resolve()
      await isFree.promise
    })
    await open.promise
    const late = database.client.begin(async (tx) => {
      await tx`insert into claims (id, partner_id) values (1, 1)`
      await isFree.promise
    })
    await until('the late one has written', async () => {
      const [row] = await other`select count(*)::int as n from pg_stat_activity
        where datname = current_database() and state = 'idle in transaction'`
      return row.n > 0 ? true : undefined
    })
    await other`insert into claims (id, partner_id) values (2, 1)`
    await other
      .begin(async (tx) => {
        await tx`insert into claims (id, partner_id) values (3, 1)`
        throw new Error('back')
      })
      .catch(() => {})
    await until('the second', async () => (idsTold().includes('2') ? true : undefined))
    expect(idsTold()).toEqual(['2'])

    isFree.resolve()
    await Promise.all([late, foreign])
    await until('the late one', async () => (idsTold().includes('1') ? true : undefined))
    await Bun.sleep(600)
    expect(idsTold()).toEqual(['2', '1'])
  })

  test('three pods and twelve writers: every row is told once', async () => {
    /* Without the circles of the records: a crowd of circles would share a message without ids. */
    const groups = defineTables({ claims: watch(claims, ['id', 'partnerId'], (row) => [`group/${row.partnerId}`]) })
    for (let index = 0; index < 3; index += 1) pod(take, groups)
    const expected: string[] = []
    await Promise.all(
      Array.from({ length: 12 }, async (_, writer) => {
        for (let index = 0; index < 40; index += 1) {
          const id = writer * 1000 + index
          const isLost = index % 7 === 3
          await other
            .begin(async (tx) => {
              await tx`insert into claims (id, partner_id) values (${id}, ${writer})`
              await Bun.sleep(Math.random() * 30)
              if (isLost) throw new Error('back')
            })
            .catch(() => {})
          if (!isLost) expected.push(String(id))
        }
      }),
    )
    await until('all of them', async () => (idsTold().length >= expected.length ? true : undefined))
    await Bun.sleep(600)
    expect(idsTold().toSorted()).toEqual(expected.toSorted())
  })

  test('a pod killed while it tells: another one repeats the pass', async () => {
    doomed = Bun.spawn(['bun', join(import.meta.dir, 'changes-pod.ts'), database.url], { stdout: 'pipe' })
    await other`insert into claims (id, partner_id) values (1, 1)`
    const { value } = await doomed.stdout.getReader().read()
    expect(new TextDecoder().decode(value)).toContain('"ids":["1"]')
    pod()
    await Bun.sleep(500)
    expect(told).toEqual([])
    doomed.kill('SIGKILL')
    await hears(1)
    expect(idsTold()).toEqual(['1'])
  })

  test('the gate is silent: the changes wait and are told when it is back, nothing twice', async () => {
    let isDown = true
    pod((messages) => (isDown ? Promise.reject(new Error('503')) : take(messages)))
    await other`insert into claims (id, partner_id) values (1, 1)`
    await Bun.sleep(700)
    await other`insert into claims (id, partner_id) values (2, 1)`
    isDown = false
    await until('both', async () => (idsTold().length >= 2 ? true : undefined))
    await Bun.sleep(400)
    expect(idsTold()).toEqual(['1', '2'])
  })
})

describe('the log', () => {
  const lines = async (): Promise<number> =>
    (await database.client<Array<{ n: number }>>`select count(*)::int as n from nuxt_stack_realtime.log`)[0]?.n ?? 0
  const age = (): Promise<unknown> =>
    database.client`update nuxt_stack_realtime.reader set turned_at = now() - interval '11 minutes'`

  test('what was told is kept for one turn and deleted at the next; what was not is kept', async () => {
    let isDown = false
    pod((messages) => (isDown ? Promise.reject(new Error('503')) : take(messages)))
    await other`insert into claims (id, partner_id) values (1, 1)`
    await hears(1)
    await age()
    await Bun.sleep(600)
    expect(await lines()).toBe(1)
    isDown = true
    await other`insert into claims (id, partner_id) values (2, 1)`
    await age()
    await until('the first is deleted', async () => ((await lines()) === 1 ? true : undefined))
    isDown = false
    await until('the second is told', async () => (idsTold().includes('2') ? true : undefined))
    expect(idsTold()).toEqual(['1', '2'])
  })

  test('the gate is silent for longer than a turn: the log does not grow without an end, everybody reads again when it is back', async () => {
    let isDown = true
    pod((messages) => (isDown ? Promise.reject(new Error('503')) : take(messages)))
    await other`insert into claims (id, partner_id) values (1, 1)`
    const old = (): Promise<unknown> =>
      database.client`update nuxt_stack_realtime.reader set saved_at = least(saved_at, now() - interval '11 minutes'), turned_at = now() - interval '11 minutes'`
    await old()
    await until('a turn', async () => {
      const [row] = await other`select turned_at > now() - interval '1 minute' as done from nuxt_stack_realtime.reader`
      return row.done ? true : undefined
    })
    await old()
    await until('the log is empty', async () => ((await lines()) === 0 ? true : undefined))
    expect(told).toEqual([])
    isDown = false
    await hears(1)
    expect(told).toEqual([{ to: ['all'], frame: { t: '@resync' } }])
  })

  test('nobody has read for longer than a turn: everybody reads again, once', async () => {
    await other`insert into claims (id, partner_id) values (1, 1)`
    await database.client`update nuxt_stack_realtime.reader set saved_at = now() - interval '1 hour', turned_at = now() - interval '1 hour'`
    pod()
    pod()
    await hears(1)
    await Bun.sleep(600)
    expect(told).toEqual([{ to: ['all'], frame: { t: '@resync' } }])
    await other`insert into claims (id, partner_id) values (2, 1)`
    await hears(2)
    expect(idsTold()).toEqual(['2'])
  })

  test('a failover: the tabs may show what the new server has never had, everybody reads again, once', async () => {
    pod()
    await other`insert into claims (id, partner_id) values (1, 1)`
    await hears(1)
    await Bun.sleep(200)
    told = []
    await database.client`update nuxt_stack_realtime.reader set server = '1/00000001'`
    pod()
    await hears(1)
    await other`insert into claims (id, partner_id) values (2, 1)`
    await until('the next', async () => (idsTold().includes('2') ? true : undefined))
    expect(told[0]).toEqual({ to: ['all'], frame: { t: '@resync' } })
    expect(told.filter(({ to }) => to[0] === 'all')).toHaveLength(1)
  })

  test('the clock of the database goes back by an hour: nobody waits for it to catch up', async () => {
    pod()
    await other`insert into claims (id, partner_id) values (1, 1)`
    await hears(1)
    await database.client`update nuxt_stack_realtime.reader
      set saved_at = now() + interval '1 hour', free_at = now() + interval '1 hour', turned_at = now() + interval '1 hour'`
    const startedAt = performance.now()
    await other`insert into claims (id, partner_id) values (2, 1)`
    await until('the second', async () => (idsTold().includes('2') ? true : undefined))
    await other`insert into claims (id, partner_id) values (3, 1)`
    await until('the third', async () => (idsTold().includes('3') ? true : undefined))
    expect(performance.now() - startedAt).toBeLessThan(1500)
  })

  test('nobody has read for an hour: the log does not grow; whoever comes back has everybody read, and it goes on', async () => {
    await other`insert into claims (id, partner_id) values (1, 1)`
    expect(await lines()).toBe(1)
    await database.client`update nuxt_stack_realtime.reader
      set saved_at = now() - interval '61 minutes', turned_at = now() - interval '61 minutes'`
    await other`insert into claims (id, partner_id) values (2, 1)`
    await other`truncate claims`
    expect(await lines()).toBe(1)
    pod()
    await hears(1)
    await until('a turn', async () => {
      await other`insert into claims (id, partner_id) values (3, 1) on conflict (id) do update set partner_id = claims.partner_id + 1`
      return idsTold().includes('3') ? true : undefined
    })
    expect(told[0]).toEqual({ to: ['all'], frame: { t: '@resync' } })
  })

  test('nobody has read for an hour: what is written once everybody has been told to read is told', async () => {
    await database.client`update nuxt_stack_realtime.reader
      set saved_at = now() - interval '61 minutes', turned_at = now() - interval '61 minutes'`
    pod(async (messages) => {
      const fates = await take(messages)
      /* The tabs have read at once, and somebody writes. */
      if (messages[0]?.frame.t === '@resync') await other`insert into claims (id, partner_id) values (7, 1)`
      return fates
    })
    await until('the write', async () => (idsTold().includes('7') ? true : undefined))
    expect(told.filter(({ frame }) => frame.t === '@resync')).toHaveLength(1)
  })

  test('nobody has read for an hour: what is written between the first look of a pod and the first line of the log is not kept from its memory', async () => {
    await database.client`update nuxt_stack_realtime.reader set turned_at = now() - interval '61 minutes'`
    const heard: unknown[] = []
    let isWritten = false
    pod(null, tables, async () => {
      /* The pod has looked, and has what was there. */
      if (heard.length === 0 || isWritten) return
      await other`insert into claims (id, partner_id) values (7, 1)`
      isWritten = true
    }).onRows('claims', (ids) => heard.push(isWritten ? (ids ?? 'any') : 'before'))
    await until('the write', async () => (heard.some((ids) => ids !== 'before') ? true : undefined))
  })

  test('a long log is deleted in portions; one that cannot be cleaned is told all the same', async () => {
    await database.client.unsafe(`
      insert into nuxt_stack_realtime.log (tab) select 'claims' from generate_series(1, 50000)`)
    await database.client.unsafe(`
      update nuxt_stack_realtime.reader set past = pg_current_snapshot(), cursor = pg_current_snapshot(), turned_at = now() - interval '11 minutes';
      create function nuxt_stack_realtime.refuse() returns trigger language plpgsql as 'begin raise exception ''statement timeout''; end';
      create trigger refuse before delete on nuxt_stack_realtime.log for each row execute function nuxt_stack_realtime.refuse()`)
    pod()
    await other`insert into claims (id, partner_id) values (1, 1)`
    await until('told', async () => (idsTold().includes('1') ? true : undefined))
    /* How many rows each statement deletes. */
    await database.client.unsafe(`
      drop trigger refuse on nuxt_stack_realtime.log;
      create table nuxt_stack_realtime.portions (rows int);
      create function nuxt_stack_realtime.note() returns trigger language plpgsql as
        'begin insert into nuxt_stack_realtime.portions select count(*) from gone; return null; end';
      create trigger note after delete on nuxt_stack_realtime.log referencing old table as gone
        for each statement execute function nuxt_stack_realtime.note()`)
    await until('cleaned', async () => ((await lines()) < 20 ? true : undefined))
    const portions = await database.client<
      { rows: number }[]
    >`select rows from nuxt_stack_realtime.portions where rows > 0`
    expect(portions.map(({ rows }) => rows)).toEqual([20_000, 20_000, 10_000])
  })

  test('the part is taken out by one command, and nothing of it is left on the tables', async () => {
    await database.client.unsafe(`drop schema nuxt_stack_realtime cascade`)
    await other`insert into claims (id, partner_id) values (1, 1)`
    expect(await other`select tgname from pg_trigger where tgname like 'nuxt_stack%'`).toHaveLength(0)
  })

  test('a copy of the database on another server, where transactions are numbered anew', async () => {
    await other`insert into claims (id, partner_id) values (1, 1)`
    await database.client`update nuxt_stack_realtime.log set tx = '900000000001'`
    await database.client`update nuxt_stack_realtime.reader set cursor = '900000000000:900000000000:', past = '900000000000:900000000000:'`
    pod()
    await hears(1)
    expect(told).toEqual([{ to: ['all'], frame: { t: '@resync' } }])
    await until('the log is empty', async () => ((await lines()) === 0 ? true : undefined))
    await other`insert into claims (id, partner_id) values (2, 1)`
    await hears(2)
    expect(idsTold()).toEqual(['2'])
  })
})

describe('what became of a message', () => {
  const messagesOf = (own: readonly ChangesMessage[]) => own.map(({ to, frame }) => ({ to, frame }))

  test('no room at the gate, or a refusal: that table is said to everybody in the same pass, the rest is not said again', async () => {
    const said: ChangesMessage[][] = []
    pod(async (own) => {
      said.push(messagesOf(own))
      return own.map(({ to, frame }) => {
        if (to[0] === 'all') return 'told'
        return frame.t === 'members' ? 'told' : to.includes('group/partner-1') ? 'full' : 'refused'
      })
    })
    await other.begin(async (tx) => {
      await tx`insert into claims (id, partner_id) values (1, 1), (2, 2)`
      await tx`insert into members (group_id, user_id) values ('a', 'b')`
    })
    await until('the marks', async () => (said.length === 2 ? true : undefined))
    await Bun.sleep(600)
    expect(said).toHaveLength(2)
    expect(said[1]).toEqual([{ to: ['all'], frame: { t: 'claims' } }])
  })

  test('told in part: the pass comes again, with the same keys for what has not changed since, on another pod too', async () => {
    const passes: Map<string, string>[] = []
    let isDown = true
    const publish: Publish = async (own) => {
      passes.push(new Map(own.map(({ frame, key }) => [frame.t, key!])))
      return own.map(({ frame }) => (isDown && frame.t === 'claims' ? 'lost' : 'told'))
    }
    pod(publish)
    await other.begin(async (tx) => {
      await tx`insert into claims (id, partner_id) values (1, 1)`
      await tx`insert into members (group_id, user_id) values ('a', 'b')`
    })
    await until('a pass', async () => (passes.length > 0 ? true : undefined))
    await Promise.all(pods.splice(0).map(({ changes, client }) => changes.stop().then(() => client.end())))
    /* The same message as before, and another change. */
    await other`update members set role = 'x'`
    const before = passes.length
    pod(publish)
    await until('another pod', async () => (passes.length > before ? true : undefined))
    isDown = false
    const [first, last] = [passes[0]!, passes[before]!]
    expect(last.get('claims')).toBe(first.get('claims'))
    expect(last.get('members')).not.toBe(first.get('members'))
    const count = passes.length
    await until('told', async () => (passes.length > count ? true : undefined))
    await Bun.sleep(400)
    expect(passes).toHaveLength(count + 1)
  })
})

describe('a pod without a gate', () => {
  test('takes nothing from the others, and keeps hearing and cleaning', async () => {
    const heard = new Set<string>()
    for (let at = 0; at < 3; at += 1)
      pod(null).onRows('claims', (ids) => {
        for (const id of ids ?? []) heard.add(id)
      })
    await Bun.sleep(300)
    await other`insert into claims (id, partner_id) values (0, 1)`
    await Bun.sleep(600)
    pod()
    for (let id = 1; id <= 20; id += 1) {
      await other`insert into claims (id, partner_id) values (${id}, 1)`
      await Bun.sleep(40)
    }
    await until('all', async () => (new Set(idsTold()).size === 21 ? true : undefined))
    /* They look four times a second, and nothing wakes them. */
    await until('all of them heard', async () => (heard.size === 21 ? true : undefined))
  })
})

describe('the pod itself', () => {
  test('its own write is told at once, inside a transaction after its end; an idle pod asks four times a second', async () => {
    pod()
    const db = drizzle({ client: pods[0]!.client })
    await Bun.sleep(400)
    const waits: number[] = []
    for (let id = 1; id <= 20; id += 1) {
      const heard = told.length
      const startedAt = performance.now()
      if (id % 2 === 0) await db.insert(claims).values({ id, partnerId: 1 })
      else
        await db.transaction(async (tx) => {
          await tx.insert(claims).values({ id, partnerId: 1 })
          await tx.execute(sql`select 1`)
        })
      const committedAt = performance.now()
      while (told.length === heard && performance.now() - startedAt < 1000) await Bun.sleep(1)
      waits.push(performance.now() - committedAt)
      await Bun.sleep(130)
    }
    expect(waits.toSorted((a, b) => a - b)[15]).toBeLessThan(60)

    queries = 0
    await Bun.sleep(1000)
    expect(queries).toBeLessThanOrEqual(5)
  })

  test('in a silence it asks the short question, with a transaction of a neighbour open too, and the whole one when there is something', async () => {
    const isFree = Promise.withResolvers<void>()
    const open = Promise.withResolvers<void>()
    const foreign = neighbour.client.begin(async (tx) => {
      await tx`select pg_current_xact_id()`
      open.resolve()
      await isFree.promise
    })
    await open.promise
    try {
      const heard: (readonly string[] | undefined)[] = []
      pod().onRows('claims', (ids) => heard.push(ids))
      await other`insert into claims (id, partner_id) values (1, 1)`
      await hears(1)
      await Bun.sleep(600)
      kinds.length = 0
      await Bun.sleep(1500)
      expect(kinds.length).toBeWithin(4, 8)
      expect(new Set(kinds)).toEqual(new Set(['short']))
      await other`insert into claims (id, partner_id) values (2, 1)`
      await hears(2)
      expect(kinds).toContain('whole')
      await until('it is heard', async () => (heard.at(-1)?.join() === '2' ? true : undefined))
    } finally {
      isFree.resolve()
      await foreign
    }
  })

  test('a question the pooler has held through a change of the server is asked again whole, at once', async () => {
    let held: Promise<unknown> = Promise.resolve()
    pod(take, tables, () => held)
    await Bun.sleep(600)
    held = Bun.sleep(1200)
    /* The question is under way by now. */
    await Bun.sleep(300)
    kinds.length = 0
    await until('the answers', async () => kinds.length > 1 || undefined)
    expect(kinds.slice(0, 2)).toEqual(['short', 'whole'])
  })

  test('a write that was open while the pod found nothing is told when it is committed', async () => {
    pod()
    await Bun.sleep(400)
    await other.begin(async (tx) => {
      await tx`insert into claims (id, partner_id) values (3, 1)`
      await Bun.sleep(900)
    })
    await hears(1)
    expect(idsTold()).toEqual(['3'])
  })

  test('a look that failed may have met another server: the next one is whole; so is the first of a new listener', async () => {
    let isDown = false
    const changes = pod(take, tables, () => (isDown ? Promise.reject(new Error('gone')) : Promise.resolve()))
    await Bun.sleep(600)
    kinds.length = 0
    changes.onRows('claims', () => {})
    await changes.caughtUp()
    expect(kinds).toContain('whole')
    await Bun.sleep(600)
    isDown = true
    await Bun.sleep(300)
    kinds.length = 0
    isDown = false
    await until('a look', async () => kinds.length > 0 || undefined)
    expect(kinds[0]).toBe('whole')
    await Bun.sleep(600)
    kinds.length = 0
    /* The process stood still, a frozen container say. */
    Bun.sleepSync(1200)
    await until('a look', async () => kinds.length > 0 || undefined)
    expect(kinds[0]).toBe('whole')
  })

  test('`onRows`: every pod hears of the ids, at the start of "any row", also when the gate is silent', async () => {
    const heard: (readonly string[] | undefined)[][] = [[], []]
    const down: Publish = () => Promise.reject(new Error('503'))
    for (const list of heard)
      pod(down).onRows('claims', (ids) => {
        list.push(ids?.toSorted())
      })
    await until('the start', async () => (heard.every((list) => list.length === 1) ? true : undefined))
    await other`insert into claims (id, partner_id) values (1, 1), (2, 1)`
    await other`insert into members (group_id, user_id) values ('a', 'b')`
    await until('both', async () => (heard.every((list) => list.length === 2) ? true : undefined))
    await other`truncate claims`
    await until('all', async () => (heard.every((list) => list.length === 3) ? true : undefined))
    expect(heard).toEqual([
      [undefined, ['1', '2'], undefined],
      [undefined, ['1', '2'], undefined],
    ])
  })
})

describe('a place in the log', () => {
  /** A pod whose first look is answered as another server would have answered it, before a failover that has lost its last writes. */
  function survivor(former: { ahead: number; server?: string }) {
    const client = postgres(database.url, { max: 3, prepare: false, onnotice: () => {} })
    const db = drizzle({ client })
    let isFirst = true
    const changes: Changes = createChanges<Tables>({
      tables,
      publish: take,
      db: {
        transaction: db.transaction.bind(db),
        execute: (async (query: Parameters<typeof db.execute>[0]) => {
          const answer = await db.execute<{ snapshot?: string; server?: string }>(query)
          const [row] = answer
          if (isFirst && row?.snapshot !== undefined) {
            isFirst = false
            const beyond = String(BigInt(row.snapshot.split(':')[1]!) + BigInt(former.ahead))
            Object.assign(row, { snapshot: `${beyond}:${beyond}:` }, former.server && { server: former.server })
          }
          return answer
        }) as typeof db.execute,
      },
    })
    pods.push({ changes, client })
    const heard: (readonly string[] | undefined)[] = []
    changes.onRows('claims', (ids) => heard.push(ids))
    return { changes, heard }
  }

  test('a failover has lost the last writes: what the pod keeps is dropped whole, and it hears of the later ones', async () => {
    const { changes, heard } = survivor({ ahead: 1_000_000 })
    await changes.caughtUp()
    await other`insert into claims (id, partner_id) values (1, 1)`
    await changes.caughtUp()
    await other`insert into claims (id, partner_id) values (2, 1)`
    await changes.caughtUp()
    expect(heard).toEqual([undefined, undefined, ['2']])
  })

  test('the new server has given more numbers than were lost before the pod is back', async () => {
    const { changes, heard } = survivor({ ahead: 5, server: '1/00000001' })
    await changes.caughtUp()
    for (let id = 1; id <= 20; id += 1) await other`insert into claims (id, partner_id) values (${id}, 1)`
    await changes.caughtUp()
    await other`insert into claims (id, partner_id) values (21, 1)`
    await changes.caughtUp()
    expect(heard).toEqual([undefined, undefined, ['21']])
  })

  test('`caughtUp`: whatever was committed before the call has been heard, by all who ask at once in two looks', async () => {
    const changes = pod()
    const heard = new Set<string>()
    changes.onRows('claims', (ids) => {
      for (const id of ids ?? []) heard.add(id)
    })
    await changes.caughtUp()
    for (let id = 1; id <= 30; id += 1) {
      await other`insert into claims (id, partner_id) values (${id}, 1)`
      await changes.caughtUp()
      expect(heard.has(String(id))).toBe(true)
    }
    await Bun.sleep(400)
    queries = 0
    await Promise.all(Array.from({ length: 100 }, () => changes.caughtUp()))
    expect(queries).toBeLessThanOrEqual(3)
  })

  test('a transaction left open on the server does not make every look go through what was told since', async () => {
    const isFree = Promise.withResolvers<void>()
    const open = Promise.withResolvers<void>()
    const foreign = neighbour.client.begin(async (tx) => {
      await tx`select pg_current_xact_id()`
      open.resolve()
      await isFree.promise
    })
    await open.promise
    try {
      /* Each line in a transaction of its own, as writes are. */
      await database.client.unsafe(`do $$ begin for i in 1..5000 loop
        insert into nuxt_stack_realtime.log (tab, rows) values ('claims', '[{"id": 1, "partnerId": 1}]'); commit; end loop; end $$`)
      const changes = pod()
      changes.onRows('claims', () => {})
      await hears(1)
      const passed = async (): Promise<number> => {
        /* A connection tells its counts once a second at most. */
        await Bun.sleep(1500)
        const [row] =
          await other`select idx_tup_read::int as n from pg_stat_user_indexes where schemaname = 'nuxt_stack_realtime' and relname = 'log'`
        return row.n
      }
      const before = await passed()
      await Bun.sleep(1500)
      expect((await passed()) - before).toBeLessThan(5000)
    } finally {
      isFree.resolve()
      await foreign
    }
  })
})

describe('the log', () => {
  const logger = createLogger('realtime')

  /** Every statement of the pod fails with this. */
  async function levels(error: Error, seconds: readonly number[]): Promise<string[]> {
    const said: string[] = []
    const spies = (['info', 'warn'] as const).map((level) =>
      spyOn(logger, level).mockImplementation(() => said.push(level)),
    )
    const start = Date.now()
    let asked = 0
    try {
      pod(take, tables, () => {
        setSystemTime(start + (seconds[asked] ?? seconds.at(-1)!) * 1000)
        asked += 1
        return Promise.reject(error)
      })
      /* `until` goes by the clock that has been moved. */
      while (asked < seconds.length) await Bun.sleep(10)
      await Bun.sleep(20)
      return said
    } finally {
      setSystemTime()
      for (const spy of spies) spy.mockRestore()
    }
  }
  const failure = (code: string, message: string) => Object.assign(new Error(message), { code })

  test('a pooler that is being replaced is no alarm, one away for more than a minute is', async () => {
    const gone = failure('57P01', 'terminating connection due to administrator command')
    expect(await levels(gone, [0, 40])).toEqual(['info'])
    expect(await levels(gone, [0, 40, 80])).toEqual(['info', 'warn'])
  })

  test('whatever does not pass by itself is one at once', async () => {
    expect(await levels(failure('42501', 'permission denied for table log'), [0])).toEqual(['warn'])
  })
})

test('the metrics: how far the reader is behind while the gate is silent, the size of the log, whose transaction is the oldest', async () => {
  const gate = startFakeGate()
  const stop = startStats({ url: gate.url, key: 'k' })
  const isFree = Promise.withResolvers<void>()
  let refusals = 1
  const changes = pod(async (messages) => {
    await isFree.promise
    /* The first pass is lost and said again whole: counted once. */
    if (refusals-- > 0) return messages.map((): Fate => 'lost')
    told.push(...messages)
    return messages.map((): Fate => 'told')
  })
  const isOpen = Promise.withResolvers<void>()
  const isOver = Promise.withResolvers<void>()
  const foreign = neighbour.client.begin(async (tx) => {
    await tx`select pg_current_xact_id()`
    isOpen.resolve()
    await isOver.promise
  })
  await isOpen.promise
  try {
    await other`insert into claims (id, partner_id) select n, 1 from generate_series(1, 3) as n`
    await other`update claims set partner_id = 2 where id = 1`
    await other`truncate members`
    for (let look = 0; look < 8; look += 1) {
      await changes.measure()
      await Bun.sleep(300)
    }
    isFree.resolve()
    await hears(1)
    await until('both are told', async () => (idsTold().filter((id) => id === '1').length >= 2 ? true : undefined))
    await changes.stop()
    await stop()
  } finally {
    isOver.resolve()
    await foreign
    await gate.stop()
  }
  const said: Record<string, number[]> = Object.fromEntries(gate.requests.flatMap(({ body }) => body.sums))
  /* Eight looks, 300 ms apart: 0, 0.3 … 2.1 s. */
  const [behind = 0, ...counts] = said.log_behind!
  expect(counts.reduce((sum, each) => sum + each, 0)).toBe(8)
  expect(behind).toBeWithin(8.4, 14)
  expect(said.log_age_seconds![0]).toBeWithin(8.4, 14)
  expect(said.log_bytes![0]! / 8).toBeGreaterThan(2 * 8192)
  /* The server is shared with other runs, and one of theirs may be older and end in the middle: the age then begins anew, once. */
  expect(said['log_horizon_seconds nobody']).toBeUndefined()
  expect(said['log_horizon_seconds neighbour']![0]).toBeWithin(3, 14)
  expect(said['changes claims']).toEqual([2])
  expect(said['told_everybody members any']).toEqual([1])
  expect(said['fresh told']![0]).toBeWithin(2.4, 8)
})

describe('what one pass says', () => {
  const rows = (count: number, partner = (_: number): number => 7) =>
    Array.from({ length: count }, (_, id) => ({ id, partnerId: partner(id) }))
  const wrong: unknown[] = []
  const notCircle = (table: string, circle: unknown): void => void wrong.push([table, circle])
  const say = (...lines: Parameters<typeof mergeChanges>[1]): ChangesMessage[] =>
    mergeChanges(tables, lines, (_, reason, error) => wrong.push(error ?? reason), notCircle)

  test('fifty ids are named, more are not', () => {
    const groups = (count: number): unknown[] =>
      say(['claims', rows(count)])
        .filter(({ to }) => to.includes('group/partner-7'))
        .map(({ frame }) => 'd' in frame)
    expect([groups(50), groups(51)]).toEqual([[true], [false]])
  })

  test('a crowd of circles shares one message without ids, and stays the crowd it is', () => {
    const [only, ...rest] = say(['claims', rows(200)])
    expect(rest).toEqual([])
    expect(only?.frame).toEqual({ t: 'claims' })
    expect(only?.to).toHaveLength(201)
  })

  test('everybody is told when nobody knows whom: any row, a column of another version, a function that throws, a table of another version', () => {
    const everybody: ChangesMessage[] = [{ to: ['all'], frame: { t: 'claims' } }]
    expect(say(['claims', rows(2)], ['claims', null])).toEqual(everybody)
    expect(say(['claims', [{ id: 1 }]])).toEqual(everybody)
    expect(wrong.splice(0)).toEqual(['any', 'column'])
    const broken = defineTables({
      claims: watch(claims, ['id'], () => {
        throw new Error('no such partner')
      }),
    })
    expect(mergeChanges(broken, [['claims', rows(1)]], (_, _reason, error) => wrong.push(error), notCircle)).toEqual(
      everybody,
    )
    expect(wrong.splice(0)).toEqual([new Error('no such partner')])
    /* The trigger of the next version is here before its pods. */
    expect(say(['next', rows(1)], ['visits', null])).toEqual([
      { to: ['all'], frame: { t: 'next' } },
      { to: ['all'], frame: { t: 'visits' } },
    ])
  })

  test('a name somebody has typed is not a circle: it is left out, the rest of the row hears', () => {
    wrong.length = 0
    const typed = defineTables({ claims: watch(claims, ['title'], ({ title }) => [`group/${title}`, 'group/staff']) })
    const lines = [['claims', [{ title: 'two words' }]]] as const
    expect(mergeChanges(typed, lines, (_, reason) => wrong.push(reason), notCircle)).toEqual([
      { to: ['group/staff'], frame: { t: 'claims' } },
    ])
    expect(wrong).toEqual([['claims', 'group/two words']])
  })

  test('long keys are many bytes: the ids that do not fit into a message are left out', () => {
    const list = defineTables({
      members: watch(members, ['groupId'], () => ['all']),
      long: watch(long, ['id'], () => ['all']),
    })
    const idsOf = (length: number): unknown =>
      mergeChanges(
        list,
        [['long', Array.from({ length: 50 }, (_, at) => ({ id: String(at).padStart(length, 'я') }))]],
        () => {},
        notCircle,
      )[0]!.frame
    expect(idsOf(30)).toHaveProperty('d')
    expect(idsOf(45)).toEqual({ t: 'long' })
  })

  describe('of a child', () => {
    const list = defineTables({
      claims: watchOf(
        claims,
        'partnerId',
        watch(partners, ['id', 'office'], ({ id, office }) => [`item/partners/${id}`, `group/${office}`]),
      ),
    })
    const row = (id: number, owner: object | null) => ({ '@id': String(id), '@of': owner })
    const north = { id: 7, office: 'north' }
    const tell = (...found: Record<string, unknown>[]) => {
      wrong.length = 0
      return mergeChanges(list, [['claims', found]], (_, reason) => wrong.push(reason), notCircle)
    }

    test('one whose owner is not known is told to everybody, not which one it is, the others to theirs', () => {
      expect(tell(row(1, north), row(2, null))).toEqual([
        { to: ['item/partners/7', 'group/north'], frame: { t: 'claims', d: { ids: ['1'] } } },
        { to: ['all'], frame: { t: 'claims' } },
      ])
      expect(wrong).toEqual(['owner'])
      expect(tell({ '@of': north })).toEqual([{ to: ['item/partners/7', 'group/north'], frame: { t: 'claims' } }])
      expect(wrong).toEqual([])
    })

    test('a crowd keeps the open records of the owners it has', () => {
      const [only, ...rest] = tell(...Array.from({ length: 201 }, (_, id) => row(id, north)))
      expect(rest).toEqual([])
      expect(only).toEqual({ to: ['item/partners/7', 'group/north'], frame: { t: 'claims' } })
    })

    test('rows of a trigger that did not know the owner, or not this column of his, are of anybody; for a pod of the former version too', () => {
      for (const found of [{ id: 1, partnerId: 7 }, row(1, { id: 7 })]) {
        expect(tell(found)).toEqual([{ to: ['all'], frame: { t: 'claims' } }])
        expect(wrong).toEqual(['column'])
      }
      const former = defineTables({ claims: watch(claims, ['id'], () => ['group/staff']) })
      /* The id of the owner must not pass for that of the row. */
      expect(mergeChanges(former, [['claims', [row(1, north)]]], () => {}, notCircle)).toEqual([
        { to: ['group/staff'], frame: { t: 'claims' } },
      ])
    })
  })

  describe('days', () => {
    /** Rows of a trigger that names them. */
    const dated = (...found: (readonly [id: number, partnerId: number, days: string | null])[]): LogRow => [
      'claims',
      found.map(([id, partnerId, days]) => ({ id, partnerId, '@days': days })),
    ]
    const dataOf = (messages: ChangesMessage[], circle: string): unknown => {
      const { frame } = messages.find(({ to }) => to.some((one) => one === circle))!
      return 'd' in frame ? frame.d : undefined
    }

    test('those of all the rows of a message, and of no other', () => {
      const messages = say(dated([1, 7, '{[10,11)}'], [2, 7, '{[20,23)}'], [3, 8, '{[90,91)}']))
      expect(dataOf(messages, 'group/partner-7')).toEqual({ ids: ['1', '2'], days: [10, 10, 20, 22] })
      expect(dataOf(messages, 'group/partner-8')).toEqual({ ids: ['3'], days: [90, 90] })
      /* A row that has gone to another partner and another day: two circles, one message, the days of both. */
      const moved = say(dated([1, 7, '{[10,11)}'], [1, 8, '{[40,41)}']))
      expect(moved).toHaveLength(1)
      expect(dataOf(moved, 'group/partner-7')).toEqual({ ids: ['1'], days: [10, 10, 40, 40] })
    })

    test('one row of an unknown day, or of the trigger of the former version, and the message says none', () => {
      const messages = say(dated([1, 7, '{[10,11)}'], [2, 7, null], [3, 8, '{[90,91)}']))
      expect(dataOf(messages, 'group/partner-7')).toEqual({ ids: ['1', '2'] })
      expect(dataOf(messages, 'group/partner-8')).toEqual({ ids: ['3'], days: [90, 90] })
      expect(dataOf(say(dated([1, 7, '{[10,11)}']), ['claims', rows(1)]), 'group/partner-7')).not.toHaveProperty('days')
    })

    test('a crowd of rows keeps its days without its ids, and the open records hear without data, or the gate would refuse', () => {
      const many = Array.from(
        { length: 201 },
        (_, id) => [id, 7, `{[${String(id % 30)},${String((id % 30) + 1)})}`] as const,
      )
      const messages = say(dated(...many))
      expect(messages).toHaveLength(2)
      expect(dataOf(messages, 'group/partner-7')).toEqual({ days: [0, 29] })
      expect(messages.find(({ to }) => to.includes('item/claims/*'))?.frame).toEqual({ t: 'claims' })
    })
  })
})
