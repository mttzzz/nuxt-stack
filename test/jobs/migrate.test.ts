import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { getRollbackPlans } from 'pg-boss'
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }
import postgres from 'postgres'

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { dropPgBossSchema, openTestDatabase, reinstallPgBossSchema } from './database.ts'

/* The pg-boss schema on a real Postgres: the rollout Job upgrades it with this same code. The old schema is
   obtained by rolling back a fresh one with pg-boss's own plans. */

const SCHEMA_VERSION = pgBossPackage.pgboss.schema

/* From this version on, the upgrade builds several indexes outside a transaction, so both parts of the plan run. */
const OLD_VERSION = 45

const database = await openTestDatabase(71)
const { client } = database

beforeEach(() => reinstallPgBossSchema(database))
afterAll(() => client.end())

/* A run of the step: returns its log record. */
async function runStep(on: postgres.Sql = client): Promise<string> {
  const lines: string[] = []
  await pgBossSchema({ name: 'test' }).run(on, (line) => lines.push(line))
  return lines.join('\n')
}

async function schemaVersion(): Promise<number | undefined> {
  const [row] = await client<Array<{ version: number }>>`select version from pgboss.version`
  return row?.version
}

/* Schema shape: indexes with their validity, and columns. */
async function schemaShape(): Promise<string[]> {
  const rows = await client<Array<{ item: string }>>`
    select pg_get_indexdef(indexrelid) || ' valid=' || indisvalid as item
    from pg_index join pg_class on pg_class.oid = indexrelid where relnamespace = 'pgboss'::regnamespace
    union all
    select table_name || '.' || column_name from information_schema.columns where table_schema = 'pgboss'`
  return rows.map(({ item }) => item).toSorted()
}

/* The plans issue BEGIN themselves, and postgres.js allows it only on a reserved connection. */
async function rollbackToOldVersion(): Promise<void> {
  const connection = await client.reserve()
  try {
    const versions = Array.from({ length: SCHEMA_VERSION - OLD_VERSION }, (_, index) => SCHEMA_VERSION - index)
    await Array.fromAsync(versions, (version) => connection.unsafe(getRollbackPlans('pgboss', version)))
  } finally {
    connection.release()
  }
}

/* Waits until the condition in the database becomes true: another session's query gives no signal. */
async function until(condition: () => Promise<boolean>): Promise<void> {
  if (await condition()) return
  await Bun.sleep(20)
  return until(condition)
}

describe('установка и обновление', () => {
  it('схемы нет — ставит версию установленного пакета; повтор ничего не меняет', async () => {
    await dropPgBossSchema(database)

    expect(await runStep()).toBe('схема установлена')
    expect(await schemaVersion()).toBe(SCHEMA_VERSION)
    expect(await runStep()).toBe('схема актуальна')
  })

  it('старую обновляет до той же, что ставится с нуля; задачи на месте', async () => {
    const fresh = await schemaShape()
    await rollbackToOldVersion()
    await client`select pgboss.create_queue('probe', '{"policy":"standard"}'::jsonb)`
    await client`insert into pgboss.job (name, data) values ('probe', '{"v":1}')`
    expect(await schemaVersion()).toBe(OLD_VERSION)

    expect(await runStep()).toBe('схема обновлена')

    expect(await schemaVersion()).toBe(SCHEMA_VERSION)
    expect(await schemaShape()).toEqual(fresh)
    expect([...(await client`select name, data from pgboss.job`)]).toEqual([{ name: 'probe', data: { v: 1 } }])
    expect(await runStep()).toBe('схема актуальна')
  })

  it('более новую не трогает: так бывает при откате образа', async () => {
    await client`update pgboss.version set version = ${SCHEMA_VERSION + 1}`

    expect(await runStep()).toBe('схема новее пакета, не тронута')
    expect(await schemaVersion()).toBe(SCHEMA_VERSION + 1)
  })
})

describe('индексы', () => {
  /* The plan's transaction has already written the new version, and the pod is killed in the middle of
     CREATE INDEX CONCURRENTLY: the first index is left invalid, the rest were never reached,
     and by the version number the schema looks up to date. */
  it('обрыв посреди постройки индекса: следующий прогон достраивает и оборванный, и остальные', async () => {
    const fresh = await schemaShape()
    await rollbackToOldVersion()
    const migrator = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} })
    const oldSnapshot = Promise.withResolvers<void>()
    const buildWaits = client.begin('isolation level repeatable read', async (sql) => {
      await sql`select 1`
      await oldSnapshot.promise
    })
    const interrupted = runStep(migrator).catch((error: unknown) => error)
    await until(async () => {
      const [cancelled] = await client`
        select pg_cancel_backend(pid) from pg_stat_activity
        where datname = current_database() and query like '%CREATE INDEX CONCURRENTLY%' and wait_event_type = 'Lock'`
      return cancelled !== undefined
    })
    expect(await interrupted).toHaveProperty(
      'message',
      expect.stringMatching(/^индекс схемы pgboss не построился: .*Повторная миграция его достроит$/u),
    )
    oldSnapshot.resolve()
    await Promise.all([buildWaits, migrator.end()])
    expect(await schemaVersion()).toBe(SCHEMA_VERSION)
    const broken = await schemaShape()
    expect(broken.filter((item) => item.endsWith('valid=false'))).toHaveLength(1)
    expect(broken.length).toBeLessThan(fresh.length)

    expect(await runStep()).toBe('схема достроена после обрыва')

    expect(await schemaShape()).toEqual(fresh)
    expect(await runStep()).toBe('схема актуальна')
  }, 20_000)

  /* This index is created only together with the schema: an interrupted upgrade cannot explain its absence. */
  it('пропал индекс, которого обновления не строят, — прогон называет его и останавливается', async () => {
    await client`drop index pgboss.job_common_i1`

    await expect(runStep()).rejects.toThrow('нет индекса job_common_i1')
  })

  it('индекс с тем же именем, но другой формы останавливает прогон', async () => {
    await client`drop index pgboss.job_common_i11`
    await client`create index job_common_i11 on pgboss.job_common (name)`

    await expect(runStep()).rejects.toThrow('индексы другой формы: job_common_i11')
  })

  /* pg-boss rebuilds bloated indexes itself, and a pod killed in the middle of REINDEX CONCURRENTLY leaves an invalid copy. */
  it('остаток прерванной перестройки (_ccnew) выкатку не останавливает', async () => {
    await client`create index job_common_i11_ccnew on pgboss.job_common (name)`
    await client`update pg_index set indisvalid = false where indexrelid = 'pgboss.job_common_i11_ccnew'::regclass`

    expect(await runStep()).toBe('схема актуальна')
  })
})

const probe = (url: string) => pgBossSchema({ name: 'test' }).before?.(url, () => {})

describe('проба пула шины', () => {
  it('на адресе базы проходит', async () => {
    await expect(probe(database.url)).resolves.toBeUndefined()
  })

  it('никто не слушает — отказ с причиной', async () => {
    await expect(probe('postgres://user:password@127.0.0.1:1/db')).rejects.toThrow(/^проба пула шины не прошла.*: ./u)
  })

  /* Bun.SQL rejects this mode with a bare TypeError when the pool is created, while the migrator's postgres.js accepts it. */
  it('адрес, который понимает только postgres.js, — тот же отказ', async () => {
    await expect(probe(`${database.url}?sslmode=no-verify`)).rejects.toThrow('проба пула шины не прошла')
  })
})
