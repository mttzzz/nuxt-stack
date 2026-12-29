import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import {
  type Changes,
  type ChangesMessage,
  createChanges,
  defineTables,
  watch,
} from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { settled } from '../../src/test/realtime.ts'
import { openTestDatabase } from '../jobs/database.ts'
import { claims, createTables } from './changes-tables.ts'

/* What a test of a portal waits for: the server of its stand, here a pod in this very process, has told of what the test has written. */

setDefaultTimeout(30_000)

const tables = defineTables({ claims: watch(claims, ['partnerId'], ({ partnerId }) => [`group/${String(partnerId)}`]) })
const database = await openTestDatabase(183)
const db = drizzle({ client: database.client })
const server = postgres(database.url, { max: 3, prepare: false, onnotice: () => {} })
afterAll(() => Promise.all([database.client.end(), server.end()]))

let told: ChangesMessage[] = []
let gate: Promise<void> = Promise.resolve()
let changes: Changes<'claims'>
beforeEach(async () => {
  await createTables(database)
  await realtimeSchema({ tables }).run(database.client, () => {})
  told = []
  gate = Promise.resolve()
  changes = createChanges({
    tables,
    db: drizzle({ client: server }),
    async publish(messages) {
      await gate
      told.push(...messages)
      return messages.map(() => 'told')
    },
  })
  changes.start()
})
afterEach(() => changes.stop())

const circlesTold = (): number => told.flatMap(({ to }) => to).length
/** 1,500 circles: the reader would rest for two seconds after them, once three are owed. */
const write = (turn: number) =>
  database.client`insert into claims (id, partner_id) select ${turn} * 10000 + n, n from generate_series(1, 1500) as n`

test('everything written before the call is told, without the pace of the reader', async () => {
  const startedAt = performance.now()
  for (let turn = 1; turn <= 6; turn += 1) {
    await write(turn)
    await settled(db)
    expect(circlesTold()).toBe(turn * 1500)
  }
  /* By its pace the last of them would have gone after six seconds. */
  expect(performance.now() - startedAt).toBeLessThan(5_000)
})

test('it does not resolve before the gate has taken them, nor waits for what is written later', async () => {
  const free = Promise.withResolvers<void>()
  gate = free.promise
  await write(1)
  let isOver = false
  const waiting = settled(db).then(() => (isOver = true))
  await Bun.sleep(600)
  expect(isOver).toBe(false)
  free.resolve()
  await waiting
  expect(circlesTold()).toBe(1500)
  /* With nothing to tell it is one look. */
  const startedAt = performance.now()
  await settled(db)
  expect(performance.now() - startedAt).toBeLessThan(100)
})
