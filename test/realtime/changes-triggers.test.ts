import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { date, integer, pgSchema, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import postgres from 'postgres'

import { defineTables, type Tables, watch, watchOf } from '../../src/realtime/changes/index.ts'
import { mergeChanges } from '../../src/realtime/changes/merge.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { bodyOf } from '../../src/realtime/changes/triggers.ts'
import { tables as voiceTables } from '../../src/voice/live.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { claims, createTables, members, tables, visits } from './changes-tables.ts'

/* What the triggers write into the log, and the migrator step that keeps them, over a real Postgres. */

setDefaultTimeout(60_000)

let database: TestDatabase
let client: postgres.Sql
const warnings: string[] = []

async function install(list: Tables = tables, appRole?: string): Promise<string[]> {
  const said: string[] = []
  await realtimeSchema({ tables: list, ...(appRole && { appRole }) }).run(client, (line) => said.push(line))
  return said
}

type Line = [tab: string, rows: Record<string, unknown>[] | null]
/** The log since the last call, the rows of a statement in the order of their text. */
async function told(): Promise<Line[]> {
  const lines = await client<Array<{ tab: string; rows: Record<string, unknown>[] | null }>>`
    with gone as (delete from nuxt_stack_realtime.log returning *) select tab, rows from gone order by tx`
  return lines.map(({ tab, rows }) => [
    tab,
    rows?.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) ?? null,
  ])
}

beforeAll(async () => {
  database = await openTestDatabase(171)
  client = postgres(database.url, {
    max: 1,
    prepare: false,
    onnotice: ({ severity, message }) => severity === 'WARNING' && warnings.push(message ?? ''),
  })
})
afterAll(() => Promise.all([client.end(), database.client.end()]))
beforeEach(async () => {
  await createTables(database)
  await install()
  warnings.length = 0
})

describe('what a statement says', () => {
  test('insert, update and delete name the rows once, a statement is one line', async () => {
    await client`insert into claims (id, partner_id) values (1, 7), (2, 7), (3, 8)`
    await client`update claims set title = 'x' where partner_id = 7`
    await client`delete from claims where id = 3`

    expect(await told()).toEqual([
      [
        'claims',
        [
          { id: 1, partnerId: 7 },
          { id: 2, partnerId: 7 },
          { id: 3, partnerId: 8 },
        ],
      ],
      [
        'claims',
        [
          { id: 1, partnerId: 7 },
          { id: 2, partnerId: 7 },
        ],
      ],
      ['claims', [{ id: 3, partnerId: 8 }]],
    ])
  })

  test('a row that moves tells of both places, a changed key of both rows', async () => {
    await client`insert into claims (id, partner_id) values (1, 7)`
    await told()
    await client`update claims set partner_id = 8`
    await client`update claims set id = 2`

    expect(await told()).toEqual([
      [
        'claims',
        [
          { id: 1, partnerId: 7 },
          { id: 1, partnerId: 8 },
        ],
      ],
      [
        'claims',
        [
          { id: 1, partnerId: 8 },
          { id: 2, partnerId: 8 },
        ],
      ],
    ])
  })

  test('an update that changes nothing, or noise alone, says nothing; among many only the changed row is named', async () => {
    await client`insert into claims (id, partner_id, extra) select i, 7, '{"a": 1}' from generate_series(1, 300) i`
    await told()
    await client`update claims set title = title, extra = '{"a": 1}'`
    await client`update claims set synced_at = now(), updated_at = now()`
    expect(await told()).toEqual([])

    await client`update claims set updated_at = now(), title = case when id = 5 then 'new' else title end`
    await client`update claims set extra = '{"a": 2}' where id = 6`
    expect(await told()).toEqual([
      ['claims', [{ id: 5, partnerId: 7 }]],
      ['claims', [{ id: 6, partnerId: 7 }]],
    ])
    expect(warnings).toEqual([])
  })

  test('without the key among the columns a bulk change stays one value for a group', async () => {
    await client`insert into members (group_id, user_id) select 'g' || i % 2, i::text from generate_series(1, 5000) i`
    await client`update members set role = 'head' where group_id = 'g1'`

    expect(await told()).toEqual([
      ['members', [{ groupId: 'g0' }, { groupId: 'g1' }]],
      ['members', [{ groupId: 'g1' }]],
    ])
  })

  test('the limit: 200 rows are named, of 201 only the partners are; of values, not of rows, when both sides differ', async () => {
    await client`insert into claims (id, partner_id) select i, 7 from generate_series(1, 200) i`
    await client`insert into claims (id, partner_id) select i, 7 from generate_series(201, 401) i`
    await client`update claims set title = 'x' where id <= 200`
    await client`update claims set title = 'y' where id <= 201`
    await client`update claims set partner_id = 8 where id <= 101`

    expect((await told()).map(([, rows]) => rows?.length ?? null)).toEqual([200, 1, 200, 1, 2])
  })

  test('truncate is "any row", a statement without rows is nothing', async () => {
    await client`delete from claims`
    await client`update claims set title = 'x'`
    await client`insert into claims (id, partner_id) select 1, 1 where false`
    await client`truncate claims`
    expect(await told()).toEqual([['claims', null]])
  })

  test('an upsert tells of the inserted and of the changed', async () => {
    await client`insert into claims (id, partner_id) values (1, 7)`
    await told()
    await client`insert into claims (id, partner_id) values (1, 8), (2, 9) on conflict (id) do update set partner_id = excluded.partner_id`
    const values = (await told()).flatMap(([, rows]) => rows)
    expect(values).toHaveLength(3)
    expect(values).toContainEqual({ id: 1, partnerId: 7 })
    expect(values).toContainEqual({ id: 1, partnerId: 8 })
    expect(values).toContainEqual({ id: 2, partnerId: 9 })
  })

  test('a table with no primary key tells of every update', async () => {
    await install({ visits: watch(visits, ['page'], () => ['all']) })
    await client`insert into visits values ('/a', 1), ('/b', 1)`
    await client`update visits set count = 2 where page = '/a'`
    expect(await told()).toEqual([
      ['visits', [{ page: '/a' }, { page: '/b' }]],
      ['visits', [{ page: '/a' }]],
    ])
  })
})

describe('a write never fails because of the log', () => {
  test('a program with a role of its own, which knows nothing of the log', async () => {
    await client.unsafe(`do $$ begin create role realtime_stranger; exception when duplicate_object then null; end $$`)
    await client`grant select, insert, update on claims to realtime_stranger`
    await client.begin(async (sql) => {
      await sql`set local role realtime_stranger`
      await sql`insert into claims (id, partner_id) values (1, 7)`
      await sql`update claims set title = 'x'`
    })
    expect(await told()).toHaveLength(2)
    expect(warnings).toEqual([])
    await client`drop owned by realtime_stranger`
    await client`drop role realtime_stranger`
  })

  test('the log is gone: the row is written, the server says why nobody hears of it', async () => {
    await client`drop table nuxt_stack_realtime.log`
    await client`insert into claims (id, partner_id) values (1, 7)`
    expect(await client`select id from claims`).toHaveLength(1)
    expect(warnings.at(-1)).toContain('the change is not told')
  })

  test('the log is not what the function was written for: the row is written all the same', async () => {
    await client`alter table nuxt_stack_realtime.log rename column rows to lines`
    await client`insert into claims (id, partner_id) values (1, 7)`
    expect(await client`select id from claims`).toHaveLength(1)
    expect(warnings.at(-1)).toContain('the change is not told')
  })

  test('a transaction of many statements takes one number: past 64 every reader of the server would look them up', async () => {
    const numbers = await client.begin(async (sql) => {
      for (let id = 1; id <= 20; id += 1) await sql`insert into claims (id, partner_id) values (${id}, 7)`
      const [row] = await sql`
        select subxact_count as count from pg_stat_get_backend_idset() as id, pg_stat_get_backend_subxact(id)
        where pg_stat_get_backend_pid(id) = pg_backend_pid()`
      return row!.count
    })
    expect(numbers).toBe(0)
    expect(await told()).toHaveLength(20)
  })

  test('the log is locked by somebody: a second, not for ever', async () => {
    const locked = Promise.withResolvers<void>()
    const free = Promise.withResolvers<void>()
    const holder = database.client.begin(async (sql) => {
      await sql`lock table nuxt_stack_realtime.log in share mode`
      locked.resolve()
      await free.promise
    })
    await locked.promise
    const startedAt = performance.now()
    await client`insert into claims (id, partner_id) values (1, 7)`
    expect(performance.now() - startedAt).toBeLessThan(2000)
    free.resolve()
    await holder
    expect(await client`select id from claims`).toHaveLength(1)
  })

  test.each([
    ['without the time of a change', ['alter table nuxt_stack_realtime.log drop column at']],
    [
      'without its server and its pace',
      [
        'alter table nuxt_stack_realtime.reader drop column server',
        'alter table nuxt_stack_realtime.reader drop column free_at',
      ],
    ],
  ])('an installation of an earlier commit, %s, comes to the same shape', async (_, statements) => {
    const shape = async () =>
      await client`
        select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
        where table_schema = 'nuxt_stack_realtime' order by table_name, column_name`
    await install()
    const whole = Array.from(await shape())
    for (const statement of statements) await client.unsafe(statement)
    expect(await install()).toEqual([expect.stringMatching(/^columns: /u)])
    expect(Array.from(await shape())).toEqual(whole)
    expect(await install()).toEqual([])
    await client`insert into claims (id, partner_id) values (1, 1)`
    expect(await told()).toHaveLength(1)
  })

  test('columns come and go under a session that has written already', async () => {
    await client`insert into claims (id, partner_id) values (1, 7)`
    await client`update claims set title = 'a'`
    await client`alter table claims add column note text`
    await client`update claims set title = 'b'`
    await client`alter table claims drop column note`
    await client`update claims set title = 'c'`
    expect(await told()).toEqual(Array.from({ length: 4 }, () => ['claims', [{ id: 1, partnerId: 7 }]]))

    /* Compared by the trigger: until the step runs again every change is "any row". */
    await client`alter table claims drop column extra`
    await client`update claims set title = 'd'`
    expect(await told()).toEqual([['claims', null]])
  })

  test('a watched column renamed past the schema: writes go on, the step refuses in words', async () => {
    await client`alter table claims rename column partner_id to partner`
    await client`insert into claims (id, partner) values (1, 7)`
    expect(await told()).toEqual([['claims', null]])
    await expect(install()).rejects.toThrow('claims: the table "claims" has no column "partner_id"')
  })
})

describe('the migrator step', () => {
  const count = async (): Promise<number> =>
    (await client`select 1 from pg_trigger where tgname like 'nuxt_stack_realtime%'`).length

  test('a second run is silent, a changed list changes what differs and removes the rest', async () => {
    expect(await install()).toEqual([])
    expect(await count()).toBe(8)

    const narrower = defineTables({ requests: watch(claims, ['partnerId'], () => ['all']), members: 'nobody' })
    expect(await install(narrower)).toEqual([
      'members is not watched any more',
      'functions: requests',
      'requests is watched',
    ])
    expect(await count()).toBe(4)
    expect(
      await client`select proname from pg_proc where pronamespace = 'nuxt_stack_realtime'::regnamespace`,
    ).toHaveLength(1)
    await client`insert into claims (id, partner_id) values (1, 7)`
    expect(await told()).toEqual([['requests', [{ partnerId: 7 }]]])
  })

  test('a table of another application is left alone, and it is said that two of them cannot share', async () => {
    const theirs = defineTables({ visitors: watch(visits, ['page'], () => ['all']) })
    await install(theirs)
    const [said, ...rest] = await install()
    expect(said).toContain('visits is watched as visitors, a name this list does not have')
    expect(said).toContain('drop function nuxt_stack_realtime."visitors" cascade')
    expect(rest).toEqual([])
    await client`insert into visits values ('/a', 1)`
    expect(await told()).toEqual([['visitors', [{ page: '/a' }]]])
    await client.unsafe(`drop function nuxt_stack_realtime."visitors" cascade`)
    expect(await install()).toEqual([])
  })

  test('a name that goes to another table leaves the former one, also when a former run was cut short', async () => {
    await client.unsafe(`create trigger nuxt_stack_realtime_insert after insert on visits referencing new table as new_rows
      for each statement execute function nuxt_stack_realtime."claims"()`)
    expect(
      await install({ claims: watch(visits, ['page'], () => ['all']), members: 'nobody', visits: 'nobody' }),
    ).toEqual(
      expect.arrayContaining([
        'claims is not watched any more',
        'members is not watched any more',
        'claims is watched',
      ]),
    )
    expect(await count()).toBe(4)
    await client`insert into claims (id, partner_id) values (1, 7)`
    await client`insert into visits values ('/a', 1)`
    expect(await told()).toEqual([['claims', [{ page: '/a' }]]])
  })

  test('a trigger switched off or dropped by hand is put back', async () => {
    await client`alter table claims disable trigger nuxt_stack_realtime_update`
    await client`drop trigger nuxt_stack_realtime_insert on claims`
    expect(await install()).toEqual(['claims is watched'])
    await client`insert into claims (id, partner_id) values (1, 7)`
    await client`update claims set title = 'x'`
    expect(await told()).toHaveLength(2)
  })

  test('a table held by a long write does not hold the writers behind the migrator for long', async () => {
    await createTables(database)
    const locked = Promise.withResolvers<void>()
    const free = Promise.withResolvers<void>()
    const holder = database.client.begin(async (sql) => {
      await sql`insert into claims (id, partner_id) values (1, 7)`
      locked.resolve()
      await free.promise
    })
    await locked.promise
    const installed = install()
    await Bun.sleep(300)
    const startedAt = performance.now()
    await database.client`insert into claims (id, partner_id) values (2, 7)`
    expect(performance.now() - startedAt).toBeLessThan(2500)
    free.resolve()
    await Promise.all([holder, installed])
    expect(await count()).toBe(8)
  })

  test('names that need quotes, and a table of another schema', async () => {
    await client.unsafe(`drop schema if exists "Old site" cascade; create schema "Old site";
      create table "Old site"."user's ""list""" (id int primary key, "Full name" text)`)
    const people = pgSchema('Old site').table(`user's "list"`, {
      id: integer('id').primaryKey(),
      name: text('Full name'),
    })
    await install({ people: watch(people, ['id', 'name'], () => ['all']) })
    await client.unsafe(`insert into "Old site"."user's ""list""" values (1, 'it''s')`)
    expect(await told()).toEqual([['people', [{ id: 1, name: "it's" }]]])
    await client`drop schema "Old site" cascade`
  })

  test('the list refuses what cannot be', () => {
    expect(() => defineTables({ claims: ' ' })).toThrow('say why nobody hears of it')
    expect(() => defineTables({ 'a b': 'x' })).toThrow('not a name')
    const entry = watch(claims, ['id'], () => ['all'])
    expect(() => defineTables({ one: entry, two: entry })).toThrow('two and one are one table')
  })
})

describe('the days of a row', () => {
  const tasks = pgTable('tasks', {
    id: integer().primaryKey(),
    place: text().notNull(),
    till: timestamp({ withTimezone: true }),
  })
  const bookings = pgTable('bookings', { place: text().notNull(), first: date(), last: date() })
  const list = defineTables({
    tasks: watch(tasks, ['id', 'place'], (row) => [`group/${row.place}`], { days: 'till' }),
    bookings: watch(bookings, ['place'], (row) => [`group/${row.place}`], { days: ['first', 'last'] }),
  })
  const day = (value: string): number => Date.parse(value) / 86_400_000
  /** As the trigger writes them, the end not included. */
  const span = (first: string, last = first, wide = 0) =>
    `[${String(day(first) - wide)},${String(day(last) + 1 + wide)})`
  const daysTold = async () => (await told()).flatMap(([, rows]) => rows?.map((row) => row['@days']) ?? [rows])

  beforeEach(async () => {
    await client`drop table if exists tasks, bookings`
    await client`create table tasks (id int primary key, place text not null, till timestamptz)`
    await client`create table bookings (place text not null, first date, last date)`
    await install(list)
  })
  afterEach(async () => {
    await client`drop table tasks, bookings`
  })

  test('a moment is of its day in UTC and of the two beside it, whatever the zone of the writer', async () => {
    for (const zone of ['Pacific/Kiritimati', 'America/Los_Angeles']) {
      await client.unsafe(`set timezone to '${zone}'`)
      await client`insert into tasks values (1, 'north', '2026-12-10 23:30Z')`
      await client`delete from tasks`
    }
    await client`reset timezone`
    expect(new Set(await daysTold())).toEqual(new Set([`{${span('2026-12-10', '2026-12-10', 1)}}`]))
  })

  test('a row that goes to another day is one value with both, also when it goes to another place', async () => {
    await client`insert into tasks values (1, 'north', '2026-12-10 12:00Z')`
    await told()
    await client`update tasks set till = '2027-02-01 12:00Z'`
    await client`update tasks set till = '2027-04-01 12:00Z', place = 'south'`
    const [december, february, april] = ['2026-12-10', '2027-02-01', '2027-04-01'].map((one) => span(one, one, 1))
    expect(await told()).toEqual([
      ['tasks', [{ id: 1, place: 'north', '@days': `{${december!},${february!}}` }]],
      [
        'tasks',
        [
          { id: 1, place: 'north', '@days': `{${february!}}` },
          { id: 1, place: 'south', '@days': `{${april!}}` },
        ],
      ],
    ])
  })

  test('from the first day to the last one, exact for a date and in either order', async () => {
    await client`insert into bookings values ('a', '2026-12-10', '2026-12-12'), ('b', '2026-12-12', '2026-12-10')`
    await client`insert into bookings values ('c', '2026-12-01', '2026-12-01'), ('c', '2026-12-02', '2026-12-02'), ('c', '2026-12-09', '2026-12-09')`
    expect(await daysTold()).toEqual([
      `{${span('2026-12-10', '2026-12-12')}}`,
      `{${span('2026-12-10', '2026-12-12')}}`,
      `{${span('2026-12-01', '2026-12-02')},${span('2026-12-09')}}`,
    ])
  })

  test('without a day, with an endless one, or beside such a row it is not known', async () => {
    await client`insert into tasks values (1, 'north', null), (2, 'north', 'infinity')`
    await client`insert into bookings values ('a', '2026-12-10', null), ('b', '2026-12-10', 'infinity'), ('c', null, null), ('c', '2026-12-10', '2026-12-10')`
    expect(await daysTold()).toEqual([null, null, null, null, null])
    await client`update tasks set till = '2026-12-10' where id = 1`
    expect(await daysTold()).toEqual([null])
    expect(warnings).toEqual([])
  })

  test('scattered days are one from the first to the last; a bulk gives them up with its ids; a table does not reach its bound sooner', async () => {
    await client`insert into bookings select 'a', day, day from (select '2026-01-01'::date + 2 * i as day from generate_series(0, 99) i) as days`
    expect(await daysTold()).toEqual([`{${span('2026-01-01', '2026-07-18')}}`])
    await client`insert into bookings select 'p' || i % 40, day, day from (select i, '2026-01-01'::date + i % 97 as day from generate_series(1, 5000) i) as days`
    expect((await told()).map(([, rows]) => rows?.length)).toEqual([40])

    await client`insert into tasks select i, 'north', '2026-12-10' from generate_series(1, 201) i`
    expect(await told()).toEqual([['tasks', [{ place: 'north' }]]])
    await client`update tasks set till = '2027-01-10' where id <= 200`
    expect((await told()).map(([, rows]) => rows?.length)).toEqual([200])
    expect(warnings).toEqual([])
  })

  test('a table that names no days has the function it had', () => {
    const { days: _, ...plain } = list.tasks
    expect(bodyOf('tasks', plain)).not.toContain('days')
    expect(() => watch(tasks, ['id'], () => ['all'], { days: 'till', noise: ['till'] })).toThrow('till is noise')
  })
})

describe('a child row tells the owner of its parent', () => {
  const designers = pgTable('designers', {
    id: integer().primaryKey(),
    partnerId: integer('partner_id').notNull(),
    name: text(),
  })
  const clients = pgTable('clients', {
    id: integer().primaryKey(),
    designerId: integer('owner').references(() => designers.id),
    name: text(),
    syncedAt: timestamp('synced_at'),
    till: date(),
  })
  const labels = pgTable('labels', { clientId: integer('client_id').notNull(), label: text().notNull() })
  const designer = watch(designers, ['id', 'partnerId'], (row) => [`user/${row.id}`, `group/admins-${row.partnerId}`])
  const list = defineTables({
    designers: designer,
    clients: watchOf(clients, 'designerId', designer, { noise: ['syncedAt'] }),
  })
  const of = (id: number, partnerId: number) => ({ id, partnerId })

  beforeEach(async () => {
    await client`drop table if exists labels, clients, designers`
    await client`create table designers (id int primary key, partner_id int not null, name text)`
    await client`create table clients (id int primary key, owner int references designers on delete cascade, name text, synced_at timestamp, till date)`
    await client`create table labels (client_id int not null, label text not null)`
    await client`insert into designers select i, 70 + i % 2 from generate_series(1, 40) i`
    await install(list)
  })
  afterEach(async () => {
    await client`drop table labels, clients, designers`
  })

  test('its own id beside the columns of the owner; what is noise or no change says nothing', async () => {
    await client`insert into clients (id, owner) values (501, 1), (502, 2)`
    await client`update clients set name = 'x' where id = 501`
    await client`update clients set name = name, synced_at = now()`
    await client`delete from clients where id = 502`
    expect(await told()).toEqual([
      [
        'clients',
        [
          { '@id': '501', '@of': of(1, 71) },
          { '@id': '502', '@of': of(2, 70) },
        ],
      ],
      ['clients', [{ '@id': '501', '@of': of(1, 71) }]],
      ['clients', [{ '@id': '502', '@of': of(2, 70) }]],
    ])
    expect(warnings).toEqual([])
  })

  test('handed to another, it tells both', async () => {
    await client`insert into clients (id, owner) values (501, 1)`
    await told()
    await client`update clients set owner = 2`
    expect(await told()).toEqual([
      [
        'clients',
        [
          { '@id': '501', '@of': of(1, 71) },
          { '@id': '501', '@of': of(2, 70) },
        ],
      ],
    ])
  })

  test('nobody is its owner, before or after, or a cascade has taken him already: that is said, and the others keep theirs', async () => {
    await client`insert into clients (id, owner) values (501, null), (502, 2)`
    await client`update clients set owner = 1 where id = 501`
    await client`delete from designers where id = 2`
    const [inserted, handed, ...gone] = await told()
    expect(inserted).toEqual([
      'clients',
      [
        { '@id': '501', '@of': null },
        { '@id': '502', '@of': of(2, 70) },
      ],
    ])
    expect(handed).toEqual([
      'clients',
      [
        { '@id': '501', '@of': of(1, 71) },
        { '@id': '501', '@of': null },
      ],
    ])
    expect(gone).toContainEqual(['clients', [{ '@id': '502', '@of': null }]])
    expect(gone).toContainEqual(['designers', [of(2, 70)]])
  })

  test('a bulk gives up the ids and keeps the owners', async () => {
    await client`insert into clients (id, owner) select i, 1 + i % 40 from generate_series(1, 200) i`
    await client`insert into clients (id, owner) select i, 1 + i % 40 from generate_series(201, 5200) i`
    await client`update clients set owner = 3 where owner in (1, 2)`
    const [few, many, moved] = await told()
    expect([few?.[1]?.length, many?.[1]?.length]).toEqual([200, 40])
    expect(many?.[1]).toContainEqual({ '@of': of(1, 71) })
    expect(moved?.[1]).toEqual([{ '@of': of(1, 71) }, { '@of': of(2, 70) }, { '@of': of(3, 71) }])
  })

  test('the days are those of the child; without a key of its own it names no id', async () => {
    await install({
      clients: watchOf(clients, 'designerId', designer, { days: 'till' }),
      labels: watchOf(
        labels,
        'clientId',
        watch(clients, ['designerId'], (row) => [`user/${String(row.designerId)}`]),
      ),
    })
    await client`insert into clients (id, owner, till) values (501, 1, '2026-12-10')`
    await client`update clients set till = '2027-02-01'`
    await client`insert into labels values (501, 'a'), (501, 'b')`
    const day = (text_: string): number => Date.parse(text_) / 86_400_000
    const [december, february] = ['2026-12-10', '2027-02-01'].map(
      (one) => `[${String(day(one))},${String(day(one) + 1)})`,
    )
    expect(await told()).toEqual([
      ['clients', [{ '@id': '501', '@of': of(1, 71), '@days': `{${december!}}` }]],
      ['clients', [{ '@id': '501', '@of': of(1, 71), '@days': `{${december!},${february!}}` }]],
      ['labels', [{ '@of': { designerId: 1 } }]],
    ])
  })

  test('what cannot be is refused where it is written, and what the database has not by the step', async () => {
    expect(() => defineTables({ clients: watchOf(clients, 'designerId', designer), designers: designer })).not.toThrow()
    expect(() =>
      watchOf(
        clients,
        'designerId',
        watch(claims, ['id'], () => ['all']),
      ),
    ).toThrow('watchOf: clients.designerId does not refer to the primary key of claims')
    expect(() =>
      watchOf(
        labels,
        'clientId',
        watch(visits, ['page'], () => ['all']),
      ),
    ).toThrow('watchOf: visits has no primary key of one column')
    expect(() => watchOf(clients, 'designerId', designer, { noise: ['designerId'] })).toThrow('designerId is noise')
    expect(() => watchOf(clients, 'designerId', designer, { days: 'till', noise: ['till'] })).toThrow('till is noise')
    await client`alter table designers rename column partner_id to partner`
    await expect(install({ clients: list.clients })).rejects.toThrow(
      'clients: the table "designers" has no column "partner_id"',
    )
  })
})

describe('a child row that belongs to one of two', () => {
  const drafts = pgTable('drafts', { id: integer().primaryKey(), author: text().notNull() })
  const files = pgTable('files', {
    id: integer().primaryKey(),
    claimId: integer('claim_id'),
    draftId: integer('draft_id').references(() => drafts.id),
    name: text(),
    day: date(),
  })
  const claim = watch(claims, ['id', 'partnerId'], (row) => [`item/claims/${row.id}`, `group/partner-${row.partnerId}`])
  const draft = watch(drafts, ['id', 'author'], (row) => [`item/drafts/${row.id}`, `user/${row.author}`])
  const list = defineTables({ files: watchOf(files, { claimId: claim, draftId: draft }) })
  const ofClaim = (id: number) => ({ claimId: { id, partnerId: 70 + id } })
  const ofDraft = (id: number) => ({ draftId: { id, author: `a${String(id)}` } })

  /** What the pods say of the lines, those of `tables`. */
  const say = (tablesOf: Tables, lines: readonly Line[]) => {
    const reasons: string[] = []
    const messages = mergeChanges(
      tablesOf,
      lines,
      (_, reason) => reasons.push(reason),
      () => {},
    )
    return { messages, reasons }
  }

  beforeEach(async () => {
    await client`drop table if exists files, drafts`
    await client`create table drafts (id int primary key, author text not null)`
    await client`create table files (id int primary key, claim_id int, draft_id int, name text, day date)`
    await client`insert into claims (id, partner_id) select i, 70 + i from generate_series(1, 20) i`
    await client`insert into drafts select i, 'a' || i from generate_series(1, 20) i`
    await install(list)
    await told()
  })
  afterEach(async () => {
    await client`drop table files, drafts`
  })

  test('the first key that is set decides', async () => {
    await client`insert into files (id, claim_id, draft_id) values (501, 1, null), (502, null, 1), (503, 2, 3)`
    const lines = await told()
    expect(lines).toEqual([
      [
        'files',
        [
          { '@id': '501', '@by': ofClaim(1) },
          { '@id': '503', '@by': ofClaim(2) },
          { '@id': '502', '@by': ofDraft(1) },
        ],
      ],
    ])
    expect(say(list, lines)).toEqual({
      messages: [
        { to: ['item/claims/1', 'group/partner-71'], frame: { t: 'files', d: { ids: ['501'] } } },
        { to: ['item/claims/2', 'group/partner-72'], frame: { t: 'files', d: { ids: ['503'] } } },
        { to: ['item/drafts/1', 'user/a1'], frame: { t: 'files', d: { ids: ['502'] } } },
      ],
      reasons: [],
    })
    expect(warnings).toEqual([])
  })

  test('a draft becomes a claim: both hear', async () => {
    await client`insert into files (id, draft_id) values (501, 5)`
    await told()
    await client`update files set draft_id = null, claim_id = 6`
    const { messages, reasons } = say(list, await told())
    expect(messages).toHaveLength(1)
    expect(messages[0]!.to.toSorted()).toEqual(['group/partner-76', 'item/claims/6', 'item/drafts/5', 'user/a5'])
    expect(messages[0]!.frame).toEqual({ t: 'files', d: { ids: ['501'] } })
    expect(reasons).toEqual([])
  })

  test('no key is set, or the one that decides is of nobody: everybody hears, not of which row, and why', async () => {
    await client`insert into files (id, claim_id, draft_id) values (501, null, null), (502, null, 99), (503, 99, 1), (504, 1, null)`
    const lines = await told()
    expect(lines[0]![1]!.map((row) => row['@by'])).toEqual([ofClaim(1), null, null, null])
    const { messages, reasons } = say(list, lines)
    expect(messages).toContainEqual({ to: ['all'], frame: { t: 'files' } })
    expect(messages).toHaveLength(2)
    expect(reasons).toEqual(['owner'])

    const own = watchOf(files, { claimId: claim, draftId: draft }, { unowned: 'nobody' })
    expect(say(defineTables({ files: own }), lines)).toEqual({
      messages: [{ to: ['item/claims/1', 'group/partner-71'], frame: { t: 'files', d: { ids: ['504'] } } }],
      reasons: [],
    })
  })

  test('a bulk gives up the ids and keeps the owners of both kinds; the days are those of the child', async () => {
    await install({ files: watchOf(files, { claimId: claim, draftId: draft }, { days: 'day' }) })
    await client`insert into files (id, claim_id, draft_id, day)
      select i, case when i % 2 = 0 then 1 + i % 20 end, case when i % 2 = 1 then 1 + i % 20 end, '2026-12-10' from generate_series(1, 5000) i`
    await client`update files set claim_id = 2, draft_id = null where id = 1`
    const [many, one] = await told()
    expect(many?.[1]).toHaveLength(20)
    expect(many?.[1]).toContainEqual({ '@by': ofClaim(1) })
    expect(many?.[1]).toContainEqual({ '@by': ofDraft(2) })
    const day = Date.parse('2026-12-10') / 86_400_000
    const days = `{[${String(day)},${String(day + 1)})}`
    expect(one?.[1]).toEqual([
      { '@id': '1', '@by': ofClaim(2), '@days': days },
      { '@id': '1', '@by': ofDraft(2), '@days': days },
    ])
    expect(warnings).toEqual([])
  })

  test('a rollout: a pod or a trigger that knows of one owner tells everybody, and never takes a draft for a claim', async () => {
    const id = watch(claims, ['id'], (row) => [`item/claims/${row.id}`])
    const single = defineTables({ files: watchOf(files, 'claimId', id) })
    const several = defineTables({
      files: watchOf(files, { claimId: id, draftId: watch(drafts, ['id'], (row) => [`item/drafts/${row.id}`]) }),
    })
    const everybody: ReturnType<typeof say> = {
      messages: [{ to: ['all'], frame: { t: 'files' } }],
      reasons: ['column'],
    }
    await install(several)
    await client`insert into files (id, draft_id) values (501, 5)`
    const written = await told()
    /* The last owner has a column that is called as the key is. */
    const carts = pgTable('carts', { id: integer().primaryKey(), draftId: integer('draft_id') })
    const cart = watch(carts, ['draftId'], (row) => [`item/drafts/${String(row.draftId)}`])
    for (const former of [
      single,
      defineTables({ files: watch(files, ['id', 'claimId'], () => ['group/staff']) }),
      defineTables({ files: watchOf(files, 'claimId', cart) }),
    ])
      expect(say(former, written)).toEqual(everybody)

    await install(single)
    await client`insert into files (id, claim_id) values (502, 5)`
    expect(say(several, await told())).toEqual(everybody)
    /* A key this pod has not, and a column of the second owner that the trigger has not. */
    expect(say(several, [['files', [{ '@id': '1', '@by': { orderId: { id: 1 } } }]]])).toEqual(everybody)
    expect(say(list, written)).toEqual(everybody)
  })

  test('what cannot be is refused; one owner in the braces is the function of one owner', async () => {
    expect(() => watchOf(files, { claimId: claim, draftId: claim })).toThrow(
      'watchOf: files.draftId does not refer to the primary key of claims',
    )
    /* @ts-expect-error -- a key among the noise */
    expect(() => watchOf(files, { claimId: claim, draftId: draft }, { noise: ['draftId'] })).toThrow('draftId is noise')
    expect(() => watchOf(files, {})).toThrow('watchOf: files: no owner is named')
    await install({ ...tables, files: watchOf(files, 'draftId', draft) })
    expect(await install({ ...tables, files: watchOf(files, { draftId: draft }) })).toEqual([])
    await client`alter table drafts rename column author to writer`
    await expect(install(list)).rejects.toThrow('files: the table "drafts" has no column "author"')
  })
})

/* Another text, and the migrator writes the functions of every portal again. Whoever means that puts the new sum here. */
test('the functions stay as they stand in the databases', () => {
  const claim = watch(claims, ['id', 'partnerId'], () => ['all'], { days: ['syncedAt', 'updatedAt'] })
  const bodies = Object.entries({
    ...tables,
    ...voiceTables,
    claim,
    child: watchOf(members, 'groupId', claim),
    dated: watchOf(claims, 'partnerId', claim, { noise: ['title'], days: 'syncedAt' }),
  }).map(([name, watched]) => (typeof watched === 'string' ? '' : bodyOf(name, watched)))
  expect(new Bun.CryptoHasher('sha256').update(bodies.join('')).digest('hex').slice(0, 16)).toBe('e0daf002fe8fdbee')
})

describe('a table of another application, whose role is another', () => {
  const PORTAL = 'realtime_portal'
  const OWNER = 'realtime_owner'
  const orders = pgSchema('theirs').table('orders', { id: integer('id').primaryKey(), place: text('place').notNull() })
  const list = defineTables({ orders: watch(orders, ['id', 'place'], (row) => [`group/${row.place}`]) })
  let portal: postgres.Sql
  let owner: postgres.Sql

  const installAs = async (tablesOf: Tables): Promise<string[]> => {
    const said: string[] = []
    await realtimeSchema({ tables: tablesOf }).run(portal, (line) => said.push(line))
    return said
  }
  const dropRoles = () =>
    client.unsafe(`do $$ declare name text; begin
      foreach name in array array['${PORTAL}', '${OWNER}'] loop
        if exists (select from pg_roles where rolname = name) then
          execute format('drop owned by %I cascade', name);
          execute format('drop role %I', name);
        end if;
      end loop;
    end $$`)

  beforeEach(async () => {
    await client`drop schema nuxt_stack_realtime cascade`
    await dropRoles()
    await client.unsafe(`create role ${PORTAL}; create role ${OWNER};
      create schema theirs authorization ${OWNER}; grant usage on schema theirs to ${PORTAL}`)
    await client`grant create on database ${client(new URL(database.url).pathname.slice(1))} to ${client(PORTAL)}`
    const as = async (role: string) => {
      const own = postgres(database.url, {
        max: 1,
        prepare: false,
        onnotice: ({ severity, message }) => severity === 'WARNING' && warnings.push(message ?? ''),
      })
      await own`select set_config('role', ${role}, false)`
      return own
    }
    ;[portal, owner] = await Promise.all([as(PORTAL), as(OWNER)])
    await owner`create table theirs.orders (id int primary key, place text not null)`
  })
  afterEach(async () => {
    await Promise.all([portal.end(), owner.end()])
    await dropRoles()
  })

  test('with the right of a trigger it is watched, given up and watched again; its owner needs none of ours', async () => {
    await owner`grant trigger on theirs.orders to ${owner(PORTAL)}`
    expect(await installAs(list)).toEqual(['schema installed', 'functions: orders', 'orders is watched'])
    const [rights] = await owner`select has_schema_privilege('nuxt_stack_realtime', 'usage') as "has"`
    expect(rights).toEqual({ has: false })
    await owner`insert into theirs.orders values (1, 'north')`
    await owner`update theirs.orders set place = 'south'`
    expect(await told()).toEqual([
      ['orders', [{ id: 1, place: 'north' }]],
      [
        'orders',
        [
          { id: 1, place: 'north' },
          { id: 1, place: 'south' },
        ],
      ],
    ])

    expect(await installAs({ orders: 'nobody looks at it live' })).toEqual(['theirs.orders is not watched any more'])
    await owner`delete from theirs.orders`
    expect(await told()).toEqual([])
    expect(await client`select from pg_trigger where tgrelid = 'theirs.orders'::regclass`).toHaveLength(0)

    expect(await installAs(list)).toEqual(['functions: orders', 'orders is watched'])
    await owner`insert into theirs.orders values (2, 'north')`
    expect(await told()).toHaveLength(1)
    expect(warnings).toEqual([])
  })

  test('without it the step names the grant, and nothing is watched by half', async () => {
    await expect(installAs(list)).rejects.toThrow(`grant trigger on "theirs"."orders" to "${PORTAL}"`)
    await owner`insert into theirs.orders values (1, 'north')`
    expect(warnings).toEqual([])
  })

  test('of a child both rights are asked for: to put a trigger on it, and to read what is named of its owner', async () => {
    const people = pgSchema('theirs').table('people', {
      id: integer().primaryKey(),
      place: text().notNull(),
      secret: text(),
    })
    const lines = pgSchema('theirs').table('lines', { id: integer().primaryKey(), personId: integer('person_id') })
    const ofPeople = defineTables({
      lines: watchOf(
        lines,
        'personId',
        watch(people, ['place'], (row) => [`group/${row.place}`]),
      ),
    })
    await owner`create table theirs.people (id int primary key, place text not null, secret text)`
    await owner`create table theirs.lines (id int primary key, person_id int)`
    await owner`insert into theirs.people values (1, 'north', 'x')`
    const right = `grant select ("id", "place") on "theirs"."people" to "${PORTAL}"`
    const error = await installAs(ofPeople).catch((caught: unknown) => String(caught))
    expect(error).toContain(`grant trigger on "theirs"."lines" to "${PORTAL}"`)
    expect(error).toContain(right)
    await owner`grant trigger on theirs.lines to ${owner(PORTAL)}`
    await expect(installAs(ofPeople)).rejects.toThrow(right)

    await owner.unsafe(right)
    expect(await installAs(ofPeople)).toEqual(['functions: lines', 'lines is watched'])
    await owner`insert into theirs.lines values (7, 1)`
    expect(await told()).toEqual([['lines', [{ '@id': '7', '@of': { place: 'north' } }]]])
    expect(warnings).toEqual([])
    /* Without it every change would be told to everybody. */
    await owner`revoke select ("id", "place") on theirs.people from ${owner(PORTAL)}`
    await expect(installAs(ofPeople)).rejects.toThrow(right)
  })

  test('of a child with two possible owners the right to read is asked for by the name of each', async () => {
    const theirs = pgSchema('theirs')
    const people = theirs.table('people', { id: integer().primaryKey(), place: text().notNull() })
    const guests = theirs.table('guests', { id: integer().primaryKey(), host: text().notNull() })
    const lines = theirs.table('lines', {
      id: integer().primaryKey(),
      personId: integer('person_id'),
      guestId: integer('guest_id'),
    })
    const ofBoth = defineTables({
      lines: watchOf(lines, {
        personId: watch(people, ['place'], (row) => [`group/${row.place}`]),
        guestId: watch(guests, ['host'], (row) => [`user/${row.host}`]),
      }),
    })
    await owner`create table theirs.people (id int primary key, place text not null)`
    await owner`create table theirs.guests (id int primary key, host text not null)`
    await owner`create table theirs.lines (id int primary key, person_id int, guest_id int)`
    await owner`grant trigger on theirs.lines to ${owner(PORTAL)}`
    const rights = [
      `grant select ("id", "place") on "theirs"."people" to "${PORTAL}"`,
      `grant select ("id", "host") on "theirs"."guests" to "${PORTAL}"`,
    ]
    const error = await installAs(ofBoth).catch((caught: unknown) => String(caught))
    for (const right of rights) expect(error).toContain(right)
    await owner.unsafe(rights[0]!)
    await expect(installAs(ofBoth)).rejects.toThrow(rights[1]!)

    await owner.unsafe(rights[1]!)
    expect(await installAs(ofBoth)).toEqual(['functions: lines', 'lines is watched'])
    await owner`insert into theirs.guests values (1, 'ann')`
    await owner`insert into theirs.lines values (7, null, 1)`
    expect(await told()).toEqual([['lines', [{ '@id': '7', '@by': { guestId: { host: 'ann' } } }]]])
    expect(warnings).toEqual([])
  })

  test('the right is taken away: what is watched stays, and can be given up', async () => {
    await owner`grant trigger on theirs.orders to ${owner(PORTAL)}`
    await installAs(list)
    await owner`revoke trigger on theirs.orders from ${owner(PORTAL)}`
    expect(await installAs(list)).toEqual([])
    expect(await installAs({})).toEqual([expect.stringContaining('drop function nuxt_stack_realtime."orders" cascade')])
    expect(await installAs({ orders: 'nobody' })).toEqual(['theirs.orders is not watched any more'])
  })
})

/* The types: only the named columns, and only those whose value can stand in a name. */
const typed = pgTable('typed', { id: integer('id').primaryKey(), extra: text('extra') })
watch(typed, ['id'], (row) => {
  const id: number = row.id
  // @ts-expect-error -- not named
  void row.extra
  return [`item/typed/${id}`]
})
// @ts-expect-error -- a date cannot stand in a name
watch(claims, ['updatedAt'], () => ['all'])
// @ts-expect-error -- no such column
watch(claims, ['lost'], () => ['all'])
// @ts-expect-error -- not a circle
watch(claims, ['id'], (row) => [`claims/${row.id}`])
watch(claims, ['id'], () => ['all'], { days: 'syncedAt' })
watch(claims, ['id'], () => ['all'], { days: ['syncedAt', 'updatedAt'] })
// @ts-expect-error -- no day can be taken from it
watch(claims, ['id'], () => ['all'], { days: 'title' })
const entry = watch(claims, ['id'], () => ['all'])
watchOf(typed, 'id', entry)
// @ts-expect-error -- no such column
void (() => watchOf(typed, 'lost', entry))
// @ts-expect-error -- the owner of an owner
void (() => watchOf(typed, 'id', watchOf(typed, 'id', entry)))
const pair = pgTable('pair', { id: integer('id').primaryKey(), oneId: integer('one_id'), otherId: integer('other_id') })
watchOf(pair, { oneId: entry, otherId: entry }, { noise: ['id'] })
// @ts-expect-error -- no such column
void (() => watchOf(pair, { lost: entry, otherId: entry }))
// @ts-expect-error -- the owner of an owner
void (() => watchOf(pair, { oneId: watchOf(typed, 'id', entry), otherId: entry }))
// @ts-expect-error -- a row handed to another owner would say nothing
void (() => watchOf(pair, { oneId: entry, otherId: entry }, { noise: ['otherId'] }))
