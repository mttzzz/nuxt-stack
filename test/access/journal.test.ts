import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'

import { type Journal, openJournal } from '../../src/test/access/journal.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'

/* The database is restored byte for byte, whatever a query has done to it: everything else rests on this. */

let database: TestDatabase
let journal: Journal

const TABLES = ['owners', 'orders', 'lines', 'parts', 'twins', 'totals', 'oddities', 'stamps']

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
  const planted = await journal.plant(['phone', 'birthDate', 'joinedAt'], ['o1'], ['o2', 'r1'])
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

test('чего в базе нет', async () => {
  expect(await journal.missing(['o1', 'r2', 'o3'])).toEqual(['o3'])
  expect(await journal.names()).toContain('birthDate')
  await journal.close()
})

test('настоящую базу не трогает', async () => {
  await expect(openJournal('postgres://user@127.0.0.1:1/shop')).rejects.toThrow('«shop» не тестовая')
  await journal.close()
})
