import { afterAll, beforeAll, expect, mock, test } from 'bun:test'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { H3 } from 'nitro/h3'

import { defineAuthenticatedEventHandler, defineSessionPlugin, readSession } from '../../src/access/server/index.ts'
import { createPostgresClient } from '../../src/postgres/client.ts'
import { REREAD_HEADER } from '../../src/realtime/protocol.ts'
import { defineLiveRead } from '../../src/realtime/read/index.ts'
import { READS_PATH, type Reads } from '../../src/test/stack/reads.ts'
import stand from '../../src/test/stack/runtime/reads.ts'
import { openTestDatabase } from '../jobs/database.ts'

/* What the server of a stand says an answer is made of: by where a statement was asked, whatever its text. */

await mock.module('#nuxt-stack/realtime/project', () => ({ default: { caughtUp: async () => {} } }))
const { default: turns } = await import('../../src/realtime/runtime/turns.ts')

const database = await openTestDatabase(182)
const client = createPostgresClient({ applicationName: 'live-reads', url: database.url })
const db = drizzle({ client })
afterAll(async () => {
  await Promise.all([client.end(), database.client.end()])
})

const ONE = 'select 1 as session_of_one'
const MANY = 'select 2 as sessions_of_many'
const ROWS = 'select 3 as rows'
const LATE = 'select 4 as late'
const ask = (text: string) => db.execute(sql.raw(text))
const PERSON = { user: { id: 'anna', permissions: [] }, session: { id: 's', token: 't' } }

const app = new H3({ silent: true })
  .use(stand)
  .use(turns)
  .get(
    '/api/usual',
    defineAuthenticatedEventHandler(async () => {
      setTimeout(() => void ask(LATE), 5)
      await ask(ROWS)
      return {}
    }),
  )
  .get(
    '/api/itself/:id',
    defineAuthenticatedEventHandler(async (event) => {
      await readSession(event.req.headers)
      await ask(ROWS)
      return {}
    }),
  )
  .get(
    '/api/same',
    defineAuthenticatedEventHandler(async () => {
      await Promise.all([ask(ONE), ask(MANY)])
      return {}
    }),
  )
  .get(
    '/api/shared',
    defineLiveRead({
      db,
      access: 'signed-in',
      scope: () => 'all',
      async read({ db: tx }) {
        await tx.execute(sql.raw(ROWS))
        return {}
      },
    }),
  )

const read = async (path: string, isCaused: boolean) => {
  const headers = isCaused ? { [REREAD_HEADER]: '1' } : undefined
  expect((await app.fetch(new Request(`http://app.example.com${path}`, { headers }))).status).toBe(200)
}
beforeAll(() => {
  defineSessionPlugin({
    async read() {
      await ask(ONE)
      return { headers: new Headers(), response: PERSON }
    },
    async readMany(all) {
      await ask(MANY)
      return all.map(() => PERSON)
    },
  })()
})

test('the session is no part of an answer, alone or with others, unless the answer asks for the same itself', async () => {
  for (const isCaused of [true, false]) {
    await Promise.all(
      ['/api/usual', '/api/itself/7', '/api/same', '/api/shared', '/api/shared'].map((path) => read(path, isCaused)),
    )
  }
  await Bun.sleep(30)
  const reads = (await (await app.fetch(new Request(`http://app.example.com${READS_PATH}`))).json()) as Reads
  const own = Object.entries(reads).map(([route, texts]) => [
    route,
    texts.filter((text) => [ONE, MANY, ROWS, LATE].includes(text)).toSorted(),
  ])
  expect(Object.fromEntries(own)).toEqual({
    'GET /api/usual': [ROWS],
    'GET /api/itself/:id': [ROWS],
    'GET /api/same': [ONE, MANY],
    'GET /api/shared': [ROWS],
  })
})
