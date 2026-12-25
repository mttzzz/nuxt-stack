import { SQL } from 'bun'
import { defineRelations } from 'drizzle-orm'
import { drizzle as overBun } from 'drizzle-orm/bun-sql'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle as overPostgresJs } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import type { ChecksDatabase } from '../../src/checks/ask.ts'
import { checksSchema } from '../../src/checks/migrate.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'

/* Real Postgres: the deadline, the write ban and the locks are its own, not ours. */

/** An order with no line items is the row that must not exist. */
export const orders = pgTable('checks_orders', {
  id: integer().primaryKey(),
  email: text().notNull(),
  lines: integer().notNull(),
})

const TABLES = `
drop table if exists checks_orders, checks_gate;
create table checks_orders (id int primary key, email text not null, lines int not null);
create table checks_gate (id int primary key);
create or replace function checks_touch(int) returns bool language sql volatile as
  'update checks_orders set lines = 100 where id = $1 returning true';
`

const relations = defineRelations({ orders })

export interface ChecksTestDatabase extends TestDatabase {
  /** The application pool on the project's driver, with relations, as in the projects. */
  open: (driver?: 'postgres.js' | 'Bun.SQL') => { db: ChecksDatabase; end: () => Promise<void> }
  reset: () => Promise<void>
  /** Creates orders or changes how many line items they have. */
  put: (lines: number, ...ids: number[]) => Promise<void>
  /** Locks `checks_gate` against writes and reads until the returned function is called. */
  closeGate: () => Promise<() => Promise<void>>
  /** Waits until this many queries are blocked on locks. */
  blocked: (count: number) => Promise<true>
}

export async function openChecksDatabase(number: number): Promise<ChecksTestDatabase> {
  const database = await openTestDatabase(number)
  const { client, url } = database
  await client`set client_min_messages = warning`
  return {
    ...database,
    open(driver = 'postgres.js') {
      if (driver === 'Bun.SQL') {
        const pool = new SQL(url, { max: 2, prepare: false })
        return { db: overBun({ client: pool, relations }), end: () => pool.close({ timeout: 5 }) }
      }
      const pool = postgres(url, { max: 2, prepare: false, onnotice: () => {} })
      return { db: overPostgresJs({ client: pool, relations }), end: () => pool.end({ timeout: 5 }) }
    },
    async reset() {
      await client.unsafe(TABLES)
      await client`drop schema if exists nuxt_stack_checks cascade`
      await checksSchema().run(client, () => undefined)
    },
    async put(lines, ...ids) {
      const rows = ids.map((id) => ({ id, email: `buyer-${id}@example.com`, lines }))
      await client`insert into checks_orders ${client(rows)} on conflict (id) do update set lines = excluded.lines`
    },
    async closeGate() {
      const { promise: opened, resolve } = Promise.withResolvers<void>()
      const { promise: closed, resolve: close } = Promise.withResolvers<void>()
      const holding = client.begin(async (tx) => {
        await tx`lock table checks_gate in access exclusive mode`
        close()
        await opened
      })
      await closed
      return async () => {
        resolve()
        await holding
      }
    },
    blocked: (count) =>
      until(`запросов на блокировке: ${count}`, async () => {
        const rows = await client`
          select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
        return rows.length === count ? true : undefined
      }),
  }
}
