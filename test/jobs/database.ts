import postgres from 'postgres'

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { until } from './until.ts'

/* A separate database for each test file: the files run in parallel, and each one installs and drops the
   pgboss schema itself. The lane engine removes a database whose name has the `_w<N>` suffix along with the
   lane. Numbers taken: 71–74 and 77–81 — `test/jobs`, 75 — `test/migrate`, 76 and 120–122 — `test/access`,
   82–83 — `test/sessions`, 84–85 — `test/operations`, 86–88 — `test/lists`, 97–98 — `test/uploads`,
   89–91 — `test/tables`, 92, 99 — `test/better-auth`, 93 — `test/flows`, 94 — `test/test-kit`,
   95 — `test/people`, 96, 100 — `test/inspect`, 110–114 — `test/checks`, 131–134 — `test/voice`, 141–143 — `test/avatars` (server), 151–152 — `test/telegram`, 161 — `test/profile`,
   171–173, 176, 178–180 — `test/realtime` (changes, bulk, `gate-slow`), 177 — `test/realtime/live-read.test.ts`, 175 — `test/realtime/server-app.test.ts`, 174 — `test/voice/live.test.ts`,
   181 — `test/realtime/outside.test.ts`, 182 — `test/inspect/live-reads.test.ts`,
   183 — `test/realtime/settled.test.ts`, 184 — `test/operations/words.test.ts`, 185 — `test/realtime/lists.test.ts`, 186 — `test/postgres/one-trip.test.ts`,
   187 — `test/migrate/patience.test.ts`. */

export interface TestDatabase {
  url: string
  /** Connection for assertions: two, so that one can hold a transaction. */
  client: postgres.Sql
}

export async function openTestDatabase(number: number): Promise<TestDatabase> {
  const { HOSTSTACK_DB_BASE = 'nuxt_stack', POSTGRES_URL = '' } = process.env
  const name = `${HOSTSTACK_DB_BASE}_w${String(number)}`
  const admin = postgres(POSTGRES_URL, { max: 1, onnotice: () => {} })
  try {
    const existing = await admin`select 1 from pg_database where datname = ${name}`
    if (existing.length === 0) await admin.unsafe(`create database "${name}"`)
  } finally {
    await admin.end()
  }
  const url = new URL(POSTGRES_URL)
  url.pathname = `/${name}`
  return { url: url.href, client: postgres(url.href, { max: 2, prepare: false, onnotice: () => {} }) }
}

export async function dropPgBossSchema({ client }: TestDatabase): Promise<void> {
  await client`drop schema if exists pgboss cascade`
}

/** Schema from scratch: the previous run may have left jobs and schedules behind. */
export async function reinstallPgBossSchema(database: TestDatabase): Promise<void> {
  await dropPgBossSchema(database)
  await pgBossSchema({ name: 'test' }).run(database.client, () => {})
}

export async function stateOf({ client }: TestDatabase, id: string | null): Promise<string | undefined> {
  const [row] = await client<Array<{ state: string }>>`select state from pgboss.job where id = ${id}`
  return row?.state
}

/** How many connections the bus with this name holds. */
export async function connections({ client }: TestDatabase, name: string): Promise<number> {
  const rows = await client`
    select 1 from pg_stat_activity
    where datname = current_database() and application_name = ${`${name}:pgboss`}`
  return rows.length
}

/** Waits until the bus's connections are closed by it: the server learns of it slightly later than the bus. */
export function disconnected(database: TestDatabase, name: string): Promise<true> {
  return until(`закрытие соединений ${name}`, async () =>
    (await connections(database, name)) === 0 ? true : undefined,
  )
}

/** Waits until the job reaches the state. */
export function reaches(database: TestDatabase, id: string | null, state: string): Promise<true> {
  return until(`задача ${String(id)}: ${state}`, async () =>
    (await stateOf(database, id)) === state ? true : undefined,
  ).catch(async (error: unknown) => {
    const [job] = await database.client`
      select name, state, retry_count, started_on, heartbeat_on, now() from pgboss.job where id = ${id}`
    throw new Error(`${String(error)}, а она ${JSON.stringify(job)}`, { cause: error })
  })
}
