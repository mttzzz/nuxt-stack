import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'

import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import { type Browser, chromium } from 'playwright-core'

import { type Changes, createChanges, defineTables, type Tables, watch } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { type Stand, startStand } from './client-stand.ts'

/* An import of ten thousand rows, from the statement to the reads of twenty open tabs: Postgres, the gate, Centrifugo, browsers. */

setDefaultTimeout(120_000)

const claims = pgTable('claims', {
  id: integer('id').primaryKey(),
  managerId: integer('manager_id').notNull(),
  title: text('title').notNull(),
})
const tables = defineTables({
  claims: watch(claims, ['id', 'managerId'], (row) => [`item/claims/${row.id}`, `user/m${row.managerId}`]),
})

let database: TestDatabase
let stand: Stand
let browser: Browser
let changes: Changes
beforeAll(async () => {
  database = await openTestDatabase(179)
  await database.client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists claims;
    create table claims (id int primary key, manager_id int not null, title text not null);
    insert into claims select i, i % 4, 'claim' from generate_series(1, 10000) i`)
  await realtimeSchema({ tables }).run(database.client, () => {})
  ;[stand, browser] = await Promise.all([startStand(), chromium.launch()])
  changes = createChanges<Tables>({
    tables,
    db: drizzle({ client: database.client }),
    publish: async (messages) => {
      await stand.call('publish', { messages: [...messages] })
      return messages.map(() => 'told')
    },
  })
  changes.start()
}, 180_000)
afterAll(async () => {
  await changes?.stop()
  await Promise.all([browser?.close(), stand?.stop(), database.client.end()])
})

test('of twenty tabs five read again: the four whose claims they are, and who has one of them open', async () => {
  const people = Array.from({ length: 20 }, (_, at) => `m${String(at)}`)
  await Promise.all(
    people.map((user) => stand.openTab(browser, { user, path: user === 'm19' ? '/item/17?seeded' : '/?seeded' })),
  )
  /* What a tab reads once more after it has connected is spread over some seconds. */
  await Bun.sleep(6000)
  const before = new Map(
    await Promise.all(people.map(async (user) => [user, (await stand.reads(user)).length] as const)),
  )

  await database.client`update claims set title = 'imported'`
  /* A message to a circle of its own is read at once, one to everybody within five seconds. */
  await Bun.sleep(7000)
  const again = await Promise.all(
    people.map(async (user) => (await stand.reads(user)).slice(before.get(user)).map(({ name }) => name)),
  )
  const read = Object.fromEntries(people.map((user, at) => [user, again[at]!]).filter(([, names]) => names!.length > 0))
  expect(Object.keys(read)).toEqual(['m0', 'm1', 'm2', 'm3', 'm19'])
  for (const user of ['m0', 'm1', 'm2', 'm3']) expect(read[user]).toEqual(['claims'])
})
