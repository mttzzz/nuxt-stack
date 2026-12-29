import { afterAll, beforeEach, expect, mock, setDefaultTimeout, spyOn, test } from 'bun:test'
import { AsyncLocalStorage } from 'node:async_hooks'

import { withIsolationScope } from '@sentry/bun'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { H3 } from 'nitro/h3'

import { defineSessionPlugin } from '../../src/access/server/index.ts'
import { createPostgresClient } from '../../src/postgres/client.ts'
import { type ChangesDatabase, createChanges } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { stateOf } from '../../src/realtime/difference.ts'
import { defineRealtime } from '../../src/realtime/index.ts'
import { reportTo } from '../../src/realtime/outside.ts'
import { noteReader } from '../../src/realtime/pace.ts'
import { REREAD_HEADER } from '../../src/realtime/protocol.ts'
import { defineLiveRead } from '../../src/realtime/read/index.ts'
import { channelFor, startPushes, stopPushes } from '../../src/realtime/read/push.ts'
import { captureNitroError } from '../../src/sentry/runtime/utils/capture-nitro-error.ts'
import { openTestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { startSdk } from '../sentry/helpers/sdk.ts'
import { createTables, tables } from './changes-tables.ts'

/* What a request sets going and what is not for it alone: none of it runs in the name of whoever came. */

setDefaultTimeout(30_000)

/** What a project keeps of the request it is in. */
const visitor = new AsyncLocalStorage<string>()

await mock.module('#nuxt-stack/realtime/project', () => ({ default: { caughtUp: async () => {} } }))
const { default: turns } = await import('../../src/realtime/runtime/turns.ts')

const database = await openTestDatabase(181)
const client = createPostgresClient({ applicationName: 'outside', url: database.url })
const db = drizzle({ client })
const sdk = startSdk({})
afterAll(async () => {
  await Promise.all([client.end(), database.client.end(), sdk.stop()])
})
beforeEach(async () => {
  await createTables(database)
  await realtimeSchema({ tables }).run(database.client, () => {})
})

test('the look at the log that a request waits for, and the pass its own write wakes', async () => {
  const heard: (string | undefined)[] = []
  const told: (string | undefined)[] = []
  const changes = createChanges({
    tables,
    db,
    async publish(messages) {
      told.push(visitor.getStore())
      return messages.map(() => 'told')
    },
  })
  changes.onRows('claims', () => heard.push(visitor.getStore()))
  visitor.run('starter', () => changes.start())
  try {
    for (let id = 1; id <= 20; id += 1) {
      await visitor.run('anna', async () => {
        await db.execute(sql`insert into claims (id, partner_id) values (${id}, 1)`)
        await changes.caughtUp()
      })
    }
    await until('a pass', async () => (told.length > 0 ? true : undefined))
  } finally {
    await changes.stop()
  }
  expect(heard.length).toBeGreaterThan(10)
  expect(new Set([...heard, ...told])).toEqual(new Set([undefined]))
})

test('what the memory of the pod is told when the database does not answer', async () => {
  const silent = { execute: () => new Promise(() => {}), transaction: () => new Promise(() => {}) }
  const realtime = defineRealtime<{ list: object }>({ db: silent as unknown as ChangesDatabase, tables })
  const heard: (string | undefined)[] = []
  realtime.onRows('claims', () => heard.push(visitor.getStore()))
  realtime.start()
  await visitor.run('anna', () => realtime.caughtUp())
  expect(heard).toEqual([undefined])
})

test('a run that many wait for and the reading of their sessions; its error is reported once and with nobody’s name', async () => {
  const seen: Record<string, (string | undefined)[]> = { sessions: [], runs: [] }
  const responseOf = (headers: Headers) => {
    const id = headers.get('x-user')!
    return { user: { id, permissions: [] }, session: { id: `s-${id}`, token: id } }
  }
  defineSessionPlugin({
    read: async (headers) => ({ headers: new Headers(), response: responseOf(headers) }),
    async readMany(all) {
      seen.sessions!.push(visitor.getStore())
      return all.map(responseOf)
    },
  })()
  reportTo((error) => captureNitroError(error, {}, () => true))
  const app = new H3({ silent: true, onError: (error) => captureNitroError(error, {}, () => true) }).use(turns).get(
    '/api/list',
    defineLiveRead({
      db,
      access: 'signed-in',
      scope: () => 'all',
      async read({ db: tx }) {
        seen.runs!.push(visitor.getStore())
        await tx.execute(sql`select 1 / 0`)
        return {}
      },
    }),
  )
  const ask = (id: string, isCaused: boolean) =>
    withIsolationScope(() =>
      visitor.run(id, async () =>
        app.fetch(
          new Request('http://app.example.com/api/list', {
            headers: { 'x-user': id, ...(isCaused && { [REREAD_HEADER]: '1' }) },
          }),
        ),
      ),
    )
  const usersOf = async () => (await sdk.take()).map((event) => (event as { user?: { id?: string } }).user?.id)

  /* Alone it is his. */
  expect((await ask('anna', false)).status).toBe(500)
  expect(await usersOf()).toEqual(['anna'])
  for (const isCaused of [false, true]) {
    /* The first has a run of his own, the others wait for the next one. */
    const answers = await Promise.all(['anna', 'boris', 'vera'].map((id) => ask(id, isCaused)))
    expect(answers.map(({ status }) => status)).toEqual([500, 500, 500])
    const users = await usersOf()
    expect(users).toContain(undefined)
    expect(users.filter((id) => id !== undefined && id !== 'anna')).toEqual([])
  }
  expect(seen.sessions!.length).toBeGreaterThan(0)
  expect(new Set([...seen.sessions!, ...seen.runs!])).toEqual(new Set([undefined]))
})

test('the count of those who hear the pushes', async () => {
  const real = globalThis.setInterval
  const shorter = spyOn(globalThis, 'setInterval').mockImplementation(((work: () => void) => real(work, 5)) as never)
  const asked: (string | undefined)[] = []
  startPushes({
    isWatched: () => true,
    deliver: async () => {},
    async call() {
      asked.push(visitor.getStore())
      return { is: 'lost', why: 'test' }
    },
  })
  const key = 'group/7 /api/outside?'
  for (let id = 0; id < 10; id += 1) noteReader(key, String(id))
  visitor.run('anna', () =>
    channelFor({ key, scope: 'group/7', tables: ['claims'], run: async () => {} }, stateOf({ rows: [] })!),
  )
  await until('a count', async () => (asked.length > 1 ? true : undefined))
  shorter.mockRestore()
  await stopPushes()
  expect(new Set(asked)).toEqual(new Set([undefined]))
})

test('what is owed to a gate that was silent', async () => {
  const env = { ...process.env }
  Object.assign(process.env, { REALTIME_GATE_URL: 'http://gate.example.com', REALTIME_GATE_KEY: 'k' })
  const asked: (string | undefined)[] = []
  const network = spyOn(globalThis, 'fetch').mockImplementation((async () => {
    asked.push(visitor.getStore())
    return asked.length > 1
      ? Response.json({ published: [{ offset: 1, epoch: 'e' }] })
      : Response.json({}, { status: 503 })
  }) as never)
  try {
    const realtime = defineRealtime<{ list: { id?: string } }>({})
    await visitor.run('anna', () => realtime.tell('user/1', 'list'))
    await until('the debt', async () => (asked.length > 1 ? true : undefined))
    expect(asked).toEqual(['anna', undefined])
  } finally {
    network.mockRestore()
    process.env = env
  }
})
