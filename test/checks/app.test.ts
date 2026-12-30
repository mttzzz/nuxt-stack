import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { reinstallPgBossSchema } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type FakeSentry, type SentryEvent, startFakeSentry } from '../sentry/helpers/fake-sentry.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { openChecksDatabase } from './database.ts'

/* A consumer's production build: two servers, a real Postgres and everything they sent to Sentry. */

setDefaultTimeout(60_000)

const database = await openChecksDatabase(114)
const { client, put } = database
let sentry: FakeSentry
let dir: string
let a: RunningServer
let b: RunningServer

beforeAll(async () => {
  sentry = startFakeSentry()
  await database.reset()
  await reinstallPgBossSchema(database)
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['drizzle-orm', 'pg-boss', 'postgres', 'zod'],
  })
  await buildFixture(dir, { FIXTURE_DSN: sentry.dsn })
  const env = { POSTGRES_URL: database.url, SENTRY_DISABLED: '0' }
  ;[a, b] = await Promise.all([startServer(dir, env), startServer(dir, env)])
}, 300_000)
afterAll(async () => {
  a?.kill('SIGKILL')
  b?.kill('SIGKILL')
  await Promise.all([sentry.stop(), removeFixture(dir), client.end()])
})
beforeEach(async () => {
  await database.reset()
  sentry.takeEvents()
})

const post = async (server: RunningServer, path: string) =>
  (await fetch(`${server.origin}/api/${path}`, { method: 'POST' })).json()
const about = (events: SentryEvent[], name: string) => events.filter(({ fingerprint }) => fingerprint?.[1] === name)

test('тик расписания: событие с ключом строки и без личных данных, итог — в задаче, о прежнем — тишина', async () => {
  await put(0, 7)
  const seen = sentry.envelopes.length
  const { id } = await post(a, 'tick')
  const output = await until('итог тика', async () => {
    const [job] = await client<Array<{ output: unknown }>>`
      select output from pgboss.job where id = ${id} and state = 'completed'`
    return job?.output
  })
  const unanswered = { 'orders.email': 'invalid input syntax for type integer: "[Filtered]"' }
  expect(output).toEqual({ asked: 3, found: { 'orders.empty': 1 }, unanswered })

  const events: SentryEvent[] = []
  const first = await until('событие о строке', async () => {
    events.push(...sentry.takeEvents())
    const [event] = about(events, 'orders.empty')
    return event
  })
  expect(first).toMatchObject({
    message: '[checks] заказ без позиций: новых 1, всего 1',
    extra: { args: [{ ids: ['7'] }] },
  })
  /* The second server sees what the first one reported. */
  expect(await post(b, 'run')).toEqual({ asked: 3, found: { 'orders.empty': 1 }, unanswered })
  expect(about(sentry.takeEvents(), 'orders.empty')).toEqual([])

  expect(sentry.envelopes.slice(seen).join('\n')).toContain('invalid input syntax for type integer')
  for (const text of [sentry.envelopes.slice(seen).join('\n'), a.output(), b.output()]) {
    expect(text).not.toContain('buyer-7@example.com')
  }
})

test('два сервера разом — событие о строке одно', async () => {
  await put(0, 1)
  const openGate = await database.closeGate()
  const runs = [post(a, 'run'), post(b, 'run')]
  try {
    await database.blocked(2)
  } finally {
    await openGate()
  }
  await Promise.all(runs)

  expect(about(sentry.takeEvents(), 'orders.empty')).toMatchObject([
    { message: '[checks] заказ без позиций: новых 1, всего 1' },
  ])
})
