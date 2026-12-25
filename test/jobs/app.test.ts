import { afterAll, beforeAll, beforeEach, expect, it, setDefaultTimeout } from 'bun:test'
import { join } from 'node:path'

import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { openTestDatabase, reinstallPgBossSchema } from './database.ts'

/* SIGTERM to a built server with the bus inside. The handler and the request are started before the signal,
   and they enqueue jobs after it. */

setDefaultTimeout(60_000)

const database = await openTestDatabase(81)
const { client } = database
let dir: string
let server: RunningServer | undefined

beforeAll(async () => {
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['pg-boss', 'zod'] })
  await buildFixture(dir, {})
}, 120_000)
beforeEach(() => reinstallPgBossSchema(database))
afterAll(async () => {
  /* A failed test may have left the server running. */
  server?.kill('SIGKILL')
  await removeFixture(dir)
  await client.end()
})

const post = (path: string): Promise<Response> => fetch(`${server?.origin ?? ''}/api/${path}`, { method: 'POST' })

const OUTER = { name: 'outer', state: 'completed', from: null }
const FROM_HANDLER = { name: 'inner', state: 'created', from: 'обработчик' }
const FROM_REQUEST = { name: 'inner', state: 'created', from: 'запрос' }

it.each<[string, Record<string, string>, object[]]>([
  ['под с потребителями', {}, [OUTER, FROM_HANDLER, FROM_REQUEST]],
  ['проект без шага `close`', { FIXTURE_FORGETS_CLOSE: '1' }, [OUTER, FROM_HANDLER, FROM_REQUEST]],
  ['под, который только отправляет и шину ещё не поднимал', { FIXTURE_SENDS_ONLY: '1' }, [FROM_REQUEST]],
])('%s: всё, что поставлено после сигнала, в базе; запрос отвечен, код 0', async (_name, env, expected) => {
  server = await startServer(dir, { POSTGRES_URL: database.url, ...env })
  if (expected.includes(OUTER)) {
    expect((await post('outer')).status).toBe(200)
    await server.printed('обработчик начат')
  }
  const order = post('order')
  await server.printed('запрос начат')

  server.kill('SIGTERM')

  expect((await order).status).toBe(200)
  expect(await server.exited).toBe(0)
  expect(server.output()).not.toMatch(/не уложился|не удалась|не завершились|не поставлен/u)
  expect([
    ...(await client<object[]>`select name, state, data ->> 'from' as from from pgboss.job order by created_on`),
  ]).toEqual(expected)
})
