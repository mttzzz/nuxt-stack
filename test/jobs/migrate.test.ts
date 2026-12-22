import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { getRollbackPlans } from 'pg-boss'
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }
import postgres from 'postgres'

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { dropPgBossSchema, openTestDatabase, reinstallPgBossSchema } from './database.ts'

/* Схема pg-boss на настоящем Postgres: этим же кодом её обновляет Job выкатки. Старая схема получается откатом свежей планами
   самого pg-boss. */

const SCHEMA_VERSION = pgBossPackage.pgboss.schema

/* С этой версии обновление строит несколько индексов вне транзакции, то есть работают обе части плана. */
const OLD_VERSION = 45

const database = await openTestDatabase(71)
const { client } = database

beforeEach(() => reinstallPgBossSchema(database))
afterAll(() => client.end())

/* Прогон шага: отдаёт его запись в журнале. */
async function runStep(on: postgres.Sql = client): Promise<string> {
  const lines: string[] = []
  await pgBossSchema({ name: 'test' }).run(on, (line) => lines.push(line))
  return lines.join('\n')
}

async function schemaVersion(): Promise<number | undefined> {
  const [row] = await client<Array<{ version: number }>>`select version from pgboss.version`
  return row?.version
}

/* Форма схемы: индексы с действительностью и колонки. */
async function schemaShape(): Promise<string[]> {
  const rows = await client<Array<{ item: string }>>`
    select pg_get_indexdef(indexrelid) || ' valid=' || indisvalid as item
    from pg_index join pg_class on pg_class.oid = indexrelid where relnamespace = 'pgboss'::regnamespace
    union all
    select table_name || '.' || column_name from information_schema.columns where table_schema = 'pgboss'`
  return rows.map(({ item }) => item).toSorted()
}

/* Планы открывают BEGIN сами, а postgres.js пускает его только на зарезервированном соединении. */
async function rollbackToOldVersion(): Promise<void> {
  const connection = await client.reserve()
  try {
    const versions = Array.from({ length: SCHEMA_VERSION - OLD_VERSION }, (_, index) => SCHEMA_VERSION - index)
    await Array.fromAsync(versions, (version) => connection.unsafe(getRollbackPlans('pgboss', version)))
  } finally {
    connection.release()
  }
}

/* Ждёт, пока условие в базе не станет истинным: сигнала у чужого запроса нет. */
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
  /* Транзакция плана уже записала новую версию, а под убит посреди CREATE INDEX CONCURRENTLY: первый индекс остался недействительным,
     до остальных дело не дошло, и по номеру версии схема выглядит актуальной. */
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

  /* Этот индекс ставится только вместе со схемой: оборванным обновлением его пропажу не объяснить. */
  it('пропал индекс, которого обновления не строят, — прогон называет его и останавливается', async () => {
    await client`drop index pgboss.job_common_i1`

    await expect(runStep()).rejects.toThrow('нет индекса job_common_i1')
  })

  it('индекс с тем же именем, но другой формы останавливает прогон', async () => {
    await client`drop index pgboss.job_common_i11`
    await client`create index job_common_i11 on pgboss.job_common (name)`

    await expect(runStep()).rejects.toThrow('индексы другой формы: job_common_i11')
  })

  /* Распухшие индексы pg-boss перестраивает сам, и под, убитый посреди REINDEX CONCURRENTLY, оставляет недействительную копию. */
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

  /* Bun.SQL отвергает этот режим при создании пула голой TypeError, а postgres.js мигратора его принимает. */
  it('адрес, который понимает только postgres.js, — тот же отказ', async () => {
    await expect(probe(`${database.url}?sslmode=no-verify`)).rejects.toThrow('проба пула шины не прошла')
  })
})
