/* Real `/lists` endpoints on a real Postgres behind a real server, and the app's `$fetch` is ofetch pointed at it. The
   interceptor only simulates failures: a hang, a foreign response, a cut-off body. */

import { eq, inArray, sum } from 'drizzle-orm'
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import { H3 } from 'nitro/h3'
import { ofetch } from 'ofetch'
import { z } from 'zod'

import { permission } from '../../src/access/index.ts'
import { defineSessionPlugin } from '../../src/access/server/index.ts'
import {
  dateRange,
  dateRangeWhere,
  defineListHandler,
  defineSelectHandler,
  enumArray,
  searchWhere,
} from '../../src/lists/index.ts'
import { DATE_PRESET_VALUES, presetBounds } from '../../src/tables/date-presets.ts'
import { openTestDatabase } from '../jobs/database.ts'

export const items = pgTable('tables_items', {
  id: integer().primaryKey(),
  ownerId: text('owner_id').notNull(),
  title: text().notNull(),
  status: text().notNull(),
  amount: integer().notNull(),
  updatedAt: timestamp('updated_at', { precision: 3, withTimezone: true }).notNull(),
})

export const people = pgTable('tables_people', {
  id: integer().primaryKey(),
  ownerId: text('owner_id').notNull(),
  name: text().notNull(),
})

const SCHEMA = `
drop table if exists tables_items, tables_people;
create table tables_items (
  id int primary key, owner_id text not null, title text not null, status text not null, amount int not null,
  updated_at timestamptz(3) not null
);
create table tables_people (id int primary key, owner_id text not null, name text not null);
`

/* 400 own records a minute apart, with other users' records mixed in; 150 people, one of them someone else's. */
const ROWS = `
insert into tables_items
select i, case when i > 400 then 'other' else 'me' end, 'запись ' || i, case when i % 2 = 0 then 'open' else 'done' end, i,
  timestamptz '2026-03-01 00:00:00+00' - ((i - 1) % 400 || ' minutes')::interval
from generate_series(1, 420) i;
insert into tables_people select i, case when i = 150 then 'other' else 'me' end, 'человек ' || lpad(i::text, 3, '0')
from generate_series(1, 150) i;
`

const viewItems = permission('viewItems')
/* The address for `settle()` of the current test stand. */
let fence = ''

defineSessionPlugin({
  read: async () => ({
    headers: new Headers(),
    response: { user: { id: 'me', permissions: ['viewItems'] }, session: { id: 's', token: 't' } },
  }),
})()

export interface TablesServer {
  url: string
  db: ReturnType<typeof drizzle>
  /** All received requests. */
  hits: URL[]
  /** A failure instead of the endpoint's response; `undefined` means the endpoint responds. */
  intercept: ((url: URL) => Response | Promise<Response | undefined> | undefined) | undefined
  /** Hold back the endpoint's already prepared response: the database was read for this response before it arrives. */
  late: ((url: URL) => Promise<undefined> | undefined) | undefined
  /** Data as at the start; the interceptor and the counter are empty. */
  reset: () => Promise<void>
  stop: () => Promise<void>
}

export async function openTablesServer(number: number): Promise<TablesServer> {
  const database = await openTestDatabase(number)
  const db = drizzle({ client: database.client })

  const list = defineListHandler(viewItems, {
    id: items.id,
    sort: {
      updatedAt: { column: items.updatedAt },
      title: { column: items.title },
      byOffset: { strategy: 'offset', column: items.updatedAt },
    },
    defaultSort: { sortBy: 'updatedAt', sortOrder: 'desc' },
    filters: z.object({
      status: enumArray(['open', 'done']).optional(),
      ...dateRange().shape,
      datePreset: z.enum(DATE_PRESET_VALUES).optional(),
      tz: z.string().optional(),
    }),
    scope: ({ user }) => eq(items.ownerId, user.id),
    async fetch(context) {
      const { status, dateFrom, dateTo, datePreset, tz = 'UTC' } = context.filters
      const bounds = datePreset ? presetBounds(datePreset, tz) : { from: dateFrom, to: dateTo }
      const own = [
        searchWhere(context.search, [items.title]),
        status?.length ? inArray(items.status, status) : undefined,
        dateRangeWhere(items.updatedAt, { ...bounds, kind: { moment: tz } }),
      ]
      const [rows, totalItems, sums] = await Promise.all([
        db
          .select({ ...context.columns, id: items.id, title: items.title, status: items.status })
          .from(items)
          .where(context.where(...own))
          .orderBy(...context.orderBy)
          .limit(context.take)
          .offset(context.skip),
        context.withTotal ? db.$count(items, context.countWhere(...own)) : undefined,
        context.cursor === null
          ? db
              .select({ amount: sum(items.amount) })
              .from(items)
              .where(context.countWhere(...own))
          : undefined,
      ])
      return { rows, totalItems, extra: sums && { amount: Number(sums[0]?.amount ?? 0) } }
    },
  })

  const select = defineSelectHandler({
    db,
    table: people,
    id: people.id,
    search: [people.name],
    scope: ({ user }) => eq(people.ownerId, user.id),
    toItem: (row) => ({ value: row.id, label: row.name }),
  })

  const app = new H3({ silent: true }).get('/api/items', list).get('/api/people', select)
  const stand: Pick<TablesServer, 'hits' | 'intercept' | 'late'> = { hits: [], intercept: undefined, late: undefined }
  const server = Bun.serve({
    port: 0,
    /* A hung request must stay hung: by default Bun aborts it itself after 10 s, and code without a deadline
       would pass the deadline check. */
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/fence') return new Response('ok')
      stand.hits.push(url)
      const response = (await stand.intercept?.(url)) ?? (await app.fetch(request))
      await stand.late?.(url)
      return response
    },
  })
  /* As in Nuxt: the app's `$fetch` is in `globalThis`. */
  Reflect.set(globalThis, '$fetch', ofetch.create({ baseURL: server.url.href }))
  fence = `${server.url.href}fence`

  const full: TablesServer = Object.assign(stand, {
    url: server.url.href,
    db,
    async reset() {
      await database.client.unsafe(SCHEMA)
      await database.client.unsafe(ROWS)
      stand.hits.length = 0
      stand.intercept = undefined
      stand.late = undefined
    },
    async stop() {
      await server.stop(true)
      await database.client.end()
    },
  })
  await full.reset()
  return full
}

/** One turn of the event loop: fake timers don't hold it up, while the network and the database proceed. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Hold the endpoint's responses until `release()`: the test sets the order of events, not a delay. */
export function gate(): { hold: () => Promise<undefined>; release: () => void } {
  const { promise, resolve } = Promise.withResolvers<undefined>()
  return { hold: () => promise, release: () => resolve(undefined) }
}

/** Wait for a state; uses no timers, so it also works under `jest.useFakeTimers()`. */
export async function until(done: () => boolean, what = 'условие'): Promise<void> {
  const deadline = performance.now() + 10_000
  while (!done()) {
    if (performance.now() > deadline) throw new Error(`не дождались: ${what}`)
    await turn()
  }
}

/** Let everything already sent arrive, for "nothing else happened": several real round trips to the same server. */
export async function settle(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await fetch(fence)
  }
}
