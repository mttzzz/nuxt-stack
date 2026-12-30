import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'

import { type Journal, openJournal } from '../../src/test/access/journal.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'

/* The database is restored byte for byte, whatever a query has done to it: everything else rests on this. */

let database: TestDatabase
let journal: Journal

const TABLES = ['owners', 'orders', 'lines', 'parts', 'twins', 'totals', 'oddities', 'stamps', 'vaults']

beforeAll(async () => {
  database = await openTestDatabase(121)
  /* Midnight here is still yesterday by Greenwich time. Only new connections get the database's time zone. */
  await database.client.unsafe(`alter database ${new URL(database.url).pathname.slice(1)} set timezone to 'Asia/Tokyo'`)
  await database.client.end()
  database = await openTestDatabase(121)
})
beforeEach(async () => {
  await database.client.unsafe(`
    drop table if exists ${TABLES.join(', ')} cascade;
    create table owners (id text primary key, name text, phone text, birth_date date, joined_at timestamptz, manager_id text references owners on delete set null);
    create table orders (id text primary key, owner_id text not null references owners on delete cascade, phone text);
    create table lines (
      id int generated always as identity primary key, order_id text not null references orders on delete cascade,
      size int not null, twice int generated always as (size * 2) stored
    );
    create table parts (id int, kind text) partition by list (kind);
    create table parts_a partition of parts for values in ('a');
    create table parts_b partition of parts for values in ('b');
    create table twins (word text);
    create table totals (id int primary key, lines int not null);
    create table oddities (id int primary key, json json, nothing jsonb, point point, bytes bytea, list text[], at timestamptz, sum numeric);
    create table stamps (id int primary key, note text);
    create table vaults (
      id int primary key, api_token text, config jsonb, codes text[], note varchar(12), key_id uuid unique,
      owner_id text references owners
    );
    insert into vaults values
      (1, 'held-token', '{"a": {"b": ["deep-value", 90210]}, "c": true, "d": null}', '{one-code,two-code}', null, null, null),
      (2, '', null, null, '', null, null);
    insert into owners (id, name, phone, birth_date, manager_id) values ('o1', 'А', '1', '1990-05-01', null), ('o2', 'Б', '2', null, 'o1');
    insert into orders values ('r1', 'o1', '3'), ('r2', 'o2', null);
    insert into lines (order_id, size) values ('r1', 1), ('r2', 2);
    insert into parts values (1, 'a'), (2, 'b');
    insert into twins values ('раз'), ('раз');
    insert into totals values (1, 2);
    insert into oddities values (1, '{"b":1,  "a":2}', 'null', '(1,2)', '\\x0102', '{a,"b c"}', '2026-01-02 03:04:05.678901+00', 1.10);
    create or replace function count_lines() returns trigger language plpgsql as $$
    begin
      update totals set lines = (select count(*) from lines);
      return null;
    end $$;
    create trigger a_count after insert or delete on lines for each row execute function count_lines();
    create or replace function add_note() returns trigger language plpgsql as $$
    begin
      update stamps set note = 'дописал триггер' where id = new.id;
      return null;
    end $$;
    create trigger a_note after insert on stamps for each row execute function add_note();
  `)
  journal = await openJournal(database.url)
})
afterAll(async () => {
  await database.client.unsafe(`drop table if exists ${TABLES.join(', ')} cascade`)
  await database.client.end()
})

async function contents(): Promise<unknown[]> {
  return await Promise.all(
    TABLES.map(
      (name) =>
        database.client`select t.tableoid::regclass::text, t::text from ${database.client(name)} t order by 1, 2`,
    ),
  )
}

test('the table of the signed-in is the one whose key holds each of them, and whoever stands in it is a person', async () => {
  /* Two roles may be one person. */
  expect(await journal.persons(['o1', 'o1'], ['o2', 'r1'])).toEqual(['o2'])
  /* No table holds both: an order is no person. */
  expect(await journal.persons(['o1', 'r1'], ['o2', 'r2'])).toEqual([])
})

test('which records already hold what would be set: by the column a name stands for, one without a column says nothing', async () => {
  const asked = ['o1', 'o2', 'r1']
  expect(await journal.holding(asked, { name: 'А', comment: 'any' })).toEqual(['o1'])
  expect(await journal.holding(asked, { managerId: 'o1' })).toEqual(['o2'])
  expect(await journal.holding(asked, { name: 'А', phone: 'other' })).toEqual([])
  expect(await journal.holding(asked, { comment: 'any' })).toEqual([])
  /* Another table has the same key and the same column, with something else in it. */
  await database.client.unsafe(`insert into stamps values (1); update stamps set note = 'x'`)
  expect(await journal.holding(['1'], { note: 'x' })).toEqual([])
})

test.each<[string, string, string[]]>([
  ['каскад и set null', `delete from owners where id = 'o1'`, ['-owners', '-orders', '-lines', '~owners', '~totals']],
  ['строки, неотличимые друг от друга', `insert into twins values ('раз'), ('два')`, ['+twins', '+twins']],
  ['удалена одна из двойников', `delete from twins where ctid in (select ctid from twins limit 1)`, ['-twins']],
  ['переезд между партициями', `update parts set kind = 'b' where id = 1`, ['-parts_a', '+parts_b']],
  ['типы, которых json не хранит', `update oddities set json = '[]', nothing = null, sum = 1.1`, ['~oddities']],
  [
    'одна строка дважды',
    `update owners set name = 'В'; update owners set name = 'Г' where id = 'o1'`,
    ['~owners', '~owners', '~owners'],
  ],
  ['строка, которую тут же дописал триггер проекта', `insert into stamps values (1)`, ['+stamps', '~stamps']],
  ['запись тем же значением', `update totals set lines = lines`, ['~totals']],
])('возвращает: %s', async (_name, query, expected) => {
  const before = await contents()
  await database.client.unsafe(query)
  const changes = await journal.take()
  const signs = changes.map(
    ({ table, before: old, after }) => `${old === null ? '+' : after === null ? '-' : '~'}${table}`,
  )
  expect(signs.toSorted()).toEqual(expected.toSorted())
  expect(await contents()).toEqual(before)
  expect(await journal.take()).toEqual([])
  await journal.close()
})

test('a write that lands in the middle of the way back is taken back too', async () => {
  const before = await contents()
  await database.client`insert into stamps values (7, 'planted')`
  const { promise: isWritten, resolve: written } = Promise.withResolvers<void>()
  const { promise: mayCommit, resolve: commit } = Promise.withResolvers<void>()
  /* As a message sent after the answer notes what became of it. */
  const late = database.client.begin(async (tx) => {
    await tx`update stamps set note = 'late' where id = 7`
    written()
    await mayCommit
  })
  await isWritten
  const taken = journal.take()
  await until('the way back waits for the row', async () => {
    const [row] = await database.client`
      select 1 from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock' and query like '%nuxt_stack_access.undo%'`
    return row ? true : undefined
  })
  commit()
  await late
  expect((await taken).map(({ table }) => table)).toContain('stamps')
  expect(await journal.take()).toEqual([])
  expect(await contents()).toEqual(before)
})

test("what live messages remember is the server's own, and is not taken back", async () => {
  await journal.close()
  await database.client.unsafe(`
    drop schema if exists nuxt_stack_realtime cascade; create schema nuxt_stack_realtime;
    create table nuxt_stack_realtime.reader (id int primary key, place text);
    insert into nuxt_stack_realtime.reader values (1, 'a');
  `)
  journal = await openJournal(database.url)
  await database.client`update nuxt_stack_realtime.reader set place = 'b'`
  await database.client`insert into twins values ('два')`
  expect((await journal.take()).map(({ table }) => table)).toEqual(['twins'])
  expect(await database.client`select place from nuxt_stack_realtime.reader`).toEqual([{ place: 'b' }] as never)
  await journal.close()
  await database.client`drop schema nuxt_stack_realtime cascade`
})

test('оставленное `keep` живёт до `close`, а с ним уходит всё, вместе с триггерами', async () => {
  const before = await contents()
  await database.client`update owners set name = 'временно' where id = 'o1'`
  await journal.keep()
  await database.client`delete from owners where id = 'o1'`
  expect(await journal.take()).not.toEqual([])
  expect(await database.client`select name from owners where id = 'o1'`).toEqual([{ name: 'временно' }] as never)
  await journal.close()
  expect(await contents()).toEqual(before)
  expect(await database.client`select 1 from pg_trigger where tgname like '%nuxt_stack%'`).toHaveLength(0)
})

test('личные поля — у людей, а не у их записей; значения однозначны', async () => {
  const planted = await journal.plant(['phone', 'birthDate', 'joinedAt'], [], ['o1'], ['o2', 'r1'])
  expect(planted.map(({ field, person }) => `${field} ${person}`).toSorted()).toEqual([
    'birthDate o1',
    'birthDate o2',
    'joinedAt o1',
    'joinedAt o2',
    'phone o1',
    'phone o2',
  ])
  expect(new Set(planted.map(({ value }) => value)).size).toBe(6)
  const [owner] = await database.client<{ phone: string; birth: string; joined: string }[]>`
    select phone, birth_date::text as birth, (joined_at at time zone 'UTC')::date::text as joined from owners where id = 'o1'`
  expect(planted.filter(({ person }) => person === 'o1').map(({ value }) => value)).toEqual(
    expect.arrayContaining(Object.values(owner!)),
  )
  expect(await database.client`select phone from orders where id = 'r1'`).toEqual([{ phone: '3' }] as never)
  await journal.close()
})

test('secret columns: what stands in them, a mark only where a column is empty', async () => {
  const before = await contents()
  const columns = await journal.secrets(
    ['apiToken', 'config', 'codes', 'note', 'key_id', 'owner_id']
      .map((column) => `vaults.${column}`)
      .concat('parts.kind'),
  )
  const held = Object.fromEntries(
    columns.map(({ name, rows }) => [name, rows.flatMap(({ values }) => values).toSorted()]),
  )
  /* Rows with nothing to look for are left out; the key is what an answer names a row by. */
  expect(columns[0]!.rows.map(({ keys }) => keys)).toEqual([['1']])
  const mark = expect.stringMatching(/^[\da-f]{12}$/u)
  expect(held).toEqual({
    'vaults.apiToken': ['held-token'],
    'vaults.config': ['90210', 'deep-value'],
    'vaults.codes': ['one-code', 'two-code'],
    /* Empty everywhere: a mark per row, as short as the column allows. */
    'vaults.note': [mark, mark],
    'vaults.key_id': [expect.any(String), expect.any(String)],
    /* A foreign key holds the mark back. */
    'vaults.owner_id': [],
    'parts.kind': ['a', 'b'],
  })
  expect(new Set(held['vaults.key_id']).size).toBe(2)
  expect(columns.at(-1)!.tables.toSorted()).toEqual(['parts', 'parts_a', 'parts_b'])
  await journal.close()
  expect(await contents()).toEqual(before)
})

test('a database that cannot be put back is to be made anew, and the failure says how', async () => {
  await database.client`delete from totals`
  /* Whatever keeps a row from coming back, a taken key of somebody else's write among it: here a check nothing passes. */
  await database.client.unsafe('alter table totals add check (false) not valid')

  await expect(journal.close()).rejects.toThrow(
    /^the database "(?<name>\w+_w121)" still holds what the rights table has written .*drop database "\k<name>" with \(force\)/u,
  )
})

test('чего в базе нет', async () => {
  expect(await journal.missing(['o1', 'r2', 'o3'])).toEqual(['o3'])
  expect(await journal.names()).toContain('birthDate')
  await journal.close()
})

test('настоящую базу не трогает', async () => {
  await expect(openJournal('postgres://user@127.0.0.1:1/shop')).rejects.toThrow('the database "shop" is not a test one')
  await journal.close()
})
