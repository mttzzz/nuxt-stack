import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { integer, pgTable, text } from 'drizzle-orm/pg-core'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { openProof } from '../../src/test/inspect/live/proof.ts'
import { until } from '../../src/test/inspect/wait.ts'
import { sessionAddress } from '../../src/test/stack/database.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { type Pooler, startPgBouncer } from './fixtures/pgbouncer.ts'

/* A stand whose database address is a pooler, as in a lane that stands for a portal's cluster. */

setDefaultTimeout(300_000)

const saved = { ...process.env }
let database: TestDatabase
let pooled: Pooler
let sessions: Pooler
let server: Bun.Server<undefined>

/** A stand whose server reads at this address. */
const stand = (url: string) => ({
  host: server.url.origin,
  previewEnv: (): Record<string, string> => ({ POSTGRES_URL: url }),
})
/** The lane says: this is the pooler's address, and this the way past it. */
function lane(pooler: string, direct?: string): void {
  const { hostname, port } = new URL(pooler)
  Object.assign(process.env, { HOSTSTACK_DB_HOST: hostname, HOSTSTACK_DB_PORT: port })
  if (direct === undefined) return
  const past = new URL(direct)
  Object.assign(process.env, {
    HOSTSTACK_DB_DIRECT_HOST: past.hostname,
    HOSTSTACK_DB_DIRECT_PORT: past.port || '5432',
  })
}

beforeAll(async () => {
  database = await openTestDatabase(100)
  pooled = await startPgBouncer(database.url, 'transaction')
  sessions = await startPgBouncer(database.url, 'session')
  /* The server of the stand, as far as the proof asks it before it has pages. */
  server = Bun.serve({ port: 0, fetch: () => Response.json({}) })
})
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})
afterAll(async () => {
  await server?.stop(true)
  await Promise.all([pooled?.stop(), sessions?.stop(), database?.client.end()])
})

describe('the proof of live data and a pooler', () => {
  test('a pooler in transaction mode is told at once, with what to give', async () => {
    delete process.env.HOSTSTACK_DB_DIRECT_HOST
    delete process.env.HOSTSTACK_DB_DIRECT_PORT
    lane(pooled.url)

    const started = performance.now()
    await expect(openProof(stand(pooled.url))).rejects.toThrow(
      /пулер.*HOSTSTACK_DB_DIRECT_HOST.*HOSTSTACK_DB_DIRECT_PORT/u,
    )
    expect(performance.now() - started).toBeLessThan(10_000)
  })

  test('given the direct address, the proof goes past the pooler', async () => {
    /* Nothing answers at the pooler's address: whoever still goes there does not arrive. */
    const nowhere = new URL(database.url)
    Object.assign(nowhere, { hostname: '127.0.0.1', port: '1' })
    lane(nowhere.href, database.url)

    const proof = await openProof(stand(nowhere.href))

    await proof!.close()
  })

  test('a connection of its own and a pooler in session mode keep a session', async () => {
    delete process.env.HOSTSTACK_DB_DIRECT_HOST
    delete process.env.HOSTSTACK_DB_DIRECT_PORT
    expect(await sessionAddress(database.url)).toBe(database.url)
    expect(await sessionAddress(sessions.url)).toBe(sessions.url)
  })

  test('a walk killed with a row changed leaves the data as they were, and behind a pooler alone changes none', async () => {
    await database.client.unsafe(`
      drop schema if exists nuxt_stack_realtime cascade;
      drop table if exists notes;
      create table notes (id int primary key, title text not null);
      insert into notes values (1, 'one'), (2, 'two');`)
    const columns = { id: integer().primaryKey(), title: text().notNull() }
    const tables = defineTables({ notes: watch(pgTable('notes', columns), ['id'], () => ['all']) })
    await realtimeSchema({ tables }).run(database.client, () => {})
    const data = async (): Promise<string> => JSON.stringify(await database.client`select * from notes order by id`)
    const before = await data()
    const walk = () =>
      Bun.spawn(['bun', join(import.meta.dir, 'fixtures/rows-holder.ts'), pooled.url, 'public.notes', 'notes'], {
        env: { ...process.env },
        stdout: 'pipe',
        stderr: 'pipe',
        /* One that waits for ever must not take the test with it. */
        timeout: 30_000,
        killSignal: 'SIGKILL',
      })

    lane(pooled.url)
    delete process.env.HOSTSTACK_DB_DIRECT_HOST
    delete process.env.HOSTSTACK_DB_DIRECT_PORT
    const refused = walk()
    expect(await new Response(refused.stderr).text()).toContain('HOSTSTACK_DB_DIRECT_HOST')
    expect(await data()).toBe(before)

    lane(pooled.url, database.url)
    const killed = walk()
    const reader = killed.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('standing')
    expect(await data()).not.toBe(before)
    killed.kill('SIGKILL')
    await killed.exited

    await until(async () => (await data()) === before, 20_000)
    expect(await data()).toBe(before)
  })
})
