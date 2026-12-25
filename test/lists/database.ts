import { boolean, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'

import { openTestDatabase } from '../jobs/database.ts'

/* A real Postgres: the ordering, `NULLS`, string comparison and parameter parsing are its own, not ours. */

export const partners = pgTable('lists_partners', {
  id: integer().primaryKey(),
  name: text().notNull(),
})

export const clients = pgTable('lists_clients', {
  id: integer().primaryKey(),
  ownerId: text('owner_id').notNull(),
  partnerId: integer('partner_id'),
  name: text().notNull(),
  nickname: text(),
  archived: boolean().notNull(),
  createdAt: timestamp('created_at', { precision: 3, withTimezone: true }).notNull(),
  closedAt: timestamp('closed_at', { precision: 3, withTimezone: true }),
  seenAt: timestamp('seen_at', { precision: 3, withTimezone: true, mode: 'string' }),
})

const TABLES = `
drop table if exists lists_clients, lists_partners;
create table lists_partners (id int primary key, name text not null);
create table lists_clients (
  id int primary key, owner_id text not null, partner_id int, name text not null, nickname text, archived boolean not null,
  created_at timestamptz(3) not null, closed_at timestamptz(3), seen_at timestamptz(3)
);
create index lists_clients_created on lists_clients (created_at, id);
`

/* Equal values come in batches: there are five names, each time value repeats across eight rows, every third
   one has no nickname, every fourth one has no partner. */
const ROWS = `
insert into lists_partners select i, 'партнёр ' || (i % 2) from generate_series(1, 4) i;
insert into lists_clients
select i,
  case when i % 6 = 0 then 'other' else 'me' end,
  case when i % 4 = 0 then null else 1 + i % 4 end,
  'имя ' || (i % 5),
  case when i % 3 = 0 then null else 'ник ' || (i % 7) end,
  i % 10 = 0,
  timestamptz '2026-03-01 00:00:00.007+00' + ((i / 8) || ' seconds')::interval,
  case when i % 3 = 1 then timestamptz '2026-04-01 12:00:00.5+00' + ((i % 4) || ' days')::interval end,
  case when i % 5 = 0 then null else timestamptz '2026-05-01 00:00:00.123+00' + ((i % 9) || ' minutes')::interval end
from generate_series(1, 47) i;
`

export async function openListsDatabase(number: number) {
  const database = await openTestDatabase(number)
  const db = drizzle({ client: database.client })
  const reset = async (): Promise<void> => {
    await database.client.unsafe(TABLES)
    await database.client.unsafe(ROWS)
  }
  await reset()
  /** Ids in the order the database itself returns: the reference for paging. */
  const ids = async (query: string): Promise<number[]> => {
    const rows = await database.client.unsafe<{ id: number }[]>(query)
    return rows.map((row) => row.id)
  }
  return { ...database, db, reset, ids }
}
