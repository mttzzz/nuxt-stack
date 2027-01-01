import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getRollbackPlans } from 'pg-boss'
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }
import postgres from 'postgres'

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { migrate, type MigrateOptions, type MigrationStep, patiently } from '../../src/migrate/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { openTestDatabase, reinstallPgBossSchema } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'

/* The migrator beside somebody who uses the tables: real Postgres, real locks. */

const database = await openTestDatabase(187)
const { client, url } = database
/* Whoever holds a table: a name the refusal has to repeat. */
const report = postgres(url, { max: 2, prepare: false, onnotice: () => {}, connection: { application_name: 'report' } })

let folder = ''
const log: string[] = []
let released: Array<() => Promise<unknown>> = []

const run = (options: Omit<MigrateOptions, 'url' | 'drizzleFolder' | 'log'> = {}): Promise<void> =>
  migrate({ url, drizzleFolder: folder, log: (line) => log.push(line), ...options })

async function addMigration(name: string, ...statements: string[]): Promise<void> {
  await mkdir(join(folder, name))
  await writeFile(join(folder, name, 'migration.sql'), statements.join('\n--> statement-breakpoint\n'))
}

/* A transaction left open with what `query` has taken. */
async function hold(query: string): Promise<{ pid: number; release: () => Promise<unknown> }> {
  const taken = Promise.withResolvers<number>()
  const isOver = Promise.withResolvers<void>()
  const transaction = report.begin(async (sql) => {
    const [own] = await sql<Array<{ pid: number }>>`select pg_backend_pid() as pid`
    await sql.unsafe(query)
    taken.resolve(own!.pid)
    await isOver.promise
  })
  const release = (): Promise<unknown> => {
    isOver.resolve()
    return transaction
  }
  released.push(release)
  return { pid: await taken.promise, release }
}

const refusals = (): string[] => log.filter((line) => line.includes('ещё раз'))
const refused = (times = 1): Promise<true> =>
  until(`отказ в замке №${times}`, async () => (refusals().length >= times ? true : undefined))

const lockAwaited = (): Promise<true> =>
  until('кто-то ждёт замок', async () => {
    /* A wait for a transaction to end names no database in `pg_locks`. */
    const waiting = await client`
      select 1 from pg_locks join pg_stat_activity using (pid) where not granted and datname = current_database()`
    return waiting.length > 0 ? true : undefined
  })

const columns = async (table: string): Promise<string[]> => {
  const found = await client<Array<{ name: string }>>`
    select attname as name from pg_attribute where attrelid = to_regclass(${table}) and attnum > 0 and not attisdropped`
  return found.map(({ name }) => name)
}
const recorded = async (): Promise<number> =>
  (await client<Array<{ count: number }>>`select count(*)::int as count from drizzle.__drizzle_migrations`)[0]!.count
const exists = async (table: string): Promise<boolean> =>
  (await client<Array<{ found: boolean }>>`select to_regclass(${table}) is not null as found`)[0]!.found

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'patience-'))
  await client`drop schema if exists drizzle cascade`
  await client`drop table if exists notes, tags, seen`
  await addMigration('20260101000000_init', 'create table notes (id int primary key);')
  await run()
  log.length = 0
})
afterEach(async () => {
  await Promise.all(released.map((release) => release()))
  released = []
  await rm(folder, { recursive: true, force: true })
})
afterAll(() => Promise.all([client.end(), report.end()]))

const ADD_BODY = 'alter table notes add column body text;'

describe('a table in use', () => {
  it('holds the others no longer than the lock timeout, and is changed once it is free', async () => {
    await addMigration('20260102000000_body', ADD_BODY)
    const holder = await hold('select from notes')
    const migration = run({ patience: { lockTimeoutMs: 500 } })
    await lockAwaited()

    /* Freed by the clock: without the lock timeout the read below would wait for it. The server's timeout cannot be faked. */
    const freed = Bun.sleep(3000).then(holder.release)
    const startedAt = performance.now()
    await client`select from notes`
    expect(performance.now() - startedAt).toBeLessThan(1500)

    await Promise.all([freed, migration])
    expect(await columns('notes')).toEqual(['id', 'body'])
    expect(refusals()[0]).toContain('таблица notes занята')
  }, 20_000)

  it('never free: the refusal names the table and who holds it, without their query, and the database is as before', async () => {
    await addMigration('20260102000000_body', ADD_BODY)
    const holder = await hold('select from notes where id <> 12345678')

    const failure = await run({ patience: { lockTimeoutMs: 300, totalMs: 1500 } }).then(
      () => undefined,
      (error: unknown) => error as Error,
    )

    expect(failure?.message).toContain('таблицу notes так и не освободили')
    expect(failure?.message).toMatch(
      new RegExp(
        `pid ${holder.pid} \\(роль [^,]+, приложение report, idle in transaction, транзакция открыта \\d+ с\\)`,
        'u',
      ),
    )
    expect(failure?.message).not.toContain('12345678')
    expect(await columns('notes')).toEqual(['id'])
    expect(await recorded()).toBe(1)
  }, 20_000)

  it('refused on the second of two pending migrations, applies each once', async () => {
    await addMigration('20260102000000_tags', 'create table tags (id int primary key);')
    await addMigration('20260103000000_body', ADD_BODY)
    const holder = await hold('select from notes')
    const migration = run({ patience: { lockTimeoutMs: 200 } })

    await refused()
    expect([await exists('tags'), await recorded()]).toEqual([false, 1])
    await holder.release()
    await migration

    expect([await exists('tags'), await recorded()]).toEqual([true, 3])
    expect(await columns('notes')).toEqual(['id', 'body'])
  }, 20_000)

  /* One budget: what the first has waited is not waited again, or a run could outlive the Job of its rollout. */
  it('one patience for the whole run, not one for each table', async () => {
    await client`create table tags (id int)`
    await addMigration('20260102000000_body', ADD_BODY)
    const first = await hold('select from notes')
    await hold('select from tags')
    let startedAt = 0
    const step: MigrationStep = {
      name: 'own',
      async run(own) {
        startedAt = performance.now()
        await patiently(own, (sql) => sql`alter table tags add column body text`)
      },
    }
    const migration = run({ steps: [step], patience: { lockTimeoutMs: 100, totalMs: 4000 } })
    const freed = refused(3).then(first.release)

    await expect(migration).rejects.toThrow('таблицу tags так и не освободили')
    expect(performance.now() - startedAt).toBeLessThan(2000)
    await freed
    expect(await columns('notes')).toEqual(['id', 'body'])
  }, 30_000)

  it.each([
    ['by default', undefined, '1500ms'],
    ['with numbers of the project', { lockTimeoutMs: 700 }, '700ms'],
    ['switched off', false, '0'],
  ] as const)('%s: drizzle, a step and `after` wait alike', async (_name, patience, timeout) => {
    await addMigration('20260102000000_seen', `create table seen as select current_setting('lock_timeout') as value;`)
    const seen: string[] = []
    const look = async (own: postgres.Sql): Promise<void> => {
      const [row] = await patiently(own, (sql) => sql<Array<{ lock_timeout: string }>>`show lock_timeout`)
      seen.push(row!.lock_timeout)
    }

    await run({ patience, steps: [{ name: 'own', run: look }], after: look })

    const [drizzle] = await client<Array<{ value: string }>>`select value from seen`
    expect([drizzle!.value, ...seen]).toEqual([timeout, timeout, timeout])
  })
})

describe('what cannot run in a transaction', () => {
  const INDEX = 'create index concurrently notes_again on notes (id);'
  const isValid = async (): Promise<boolean | undefined> =>
    (
      await client<Array<{ valid: boolean }>>`
      select indisvalid as valid from pg_index where indexrelid = to_regclass('notes_again')`
    )[0]?.valid

  it('fails as it is, once and without a trace', async () => {
    await addMigration('20260102000000_tags', 'create table tags (id int);', INDEX)

    await expect(run()).rejects.toMatchObject({ cause: { code: '25001' } })

    expect(refusals()).toEqual([])
    expect([await exists('tags'), await isValid(), await recorded()]).toEqual([false, undefined, 1])
  })

  /* After its own `commit` the timeout is gone: a cancelled build would leave an invalid index behind. */
  it('after a `commit` of the migration waits as long as it takes', async () => {
    await addMigration('20260102000000_index', 'commit;', INDEX)
    const holder = await hold('insert into notes values (1)')
    const migration = run({ patience: { lockTimeoutMs: 100 } })
    await lockAwaited()
    /* Longer than the lock timeout on the server's clock, which cannot be faked. */
    await Bun.sleep(500)
    await holder.release()
    await migration

    expect([await isValid(), await recorded(), refusals()]).toEqual([true, 2, []])
  }, 20_000)

  it('is not made again once a part of it is committed', async () => {
    await addMigration(
      '20260102000000_body',
      'create table tags (id int);',
      'commit;',
      'begin;',
      `set local lock_timeout = '100ms';`,
      ADD_BODY,
    )
    await hold('select from notes')

    await expect(run()).rejects.toThrow('после COMMIT')

    expect(refusals()).toEqual([])
    expect([await exists('tags'), await recorded()]).toEqual([true, 1])
  })
})

describe('the steps of the package', () => {
  afterEach(async () => {
    await client`drop schema if exists nuxt_stack_realtime, nuxt_stack_voice, nuxt_stack_uploads, nuxt_stack_operations, pgboss cascade`
  })

  it.each([
    {
      name: 'live messages: a column its log lacks',
      step: () => realtimeSchema(),
      async before() {
        await run({ steps: [realtimeSchema()] })
        await client`alter table nuxt_stack_realtime.log drop column at`
      },
      held: 'select from nuxt_stack_realtime.log',
      done: async () => (await columns('nuxt_stack_realtime.log')).includes('at'),
    },
    {
      name: 'voice: a column a schema of an earlier version lacks',
      step: () => voiceSchema(),
      async before() {
        await run({ steps: [voiceSchema()] })
        await client`alter table nuxt_stack_voice.messages drop column sent_as`
      },
      held: 'select from nuxt_stack_voice.messages',
      done: async () => (await columns('nuxt_stack_voice.messages')).includes('sent_as'),
    },
    {
      name: 'pg-boss: the schema of the version before',
      step: () => pgBossSchema({ name: 'test' }),
      async before() {
        await reinstallPgBossSchema(database)
        const connection = await client.reserve()
        await connection.unsafe(getRollbackPlans('pgboss', pgBossPackage.pgboss.schema))
        connection.release()
      },
      held: 'lock table pgboss.version in exclusive mode',
      done: async () => {
        const [row] = await client<Array<{ version: number }>>`select version from pgboss.version`
        return row!.version === pgBossPackage.pgboss.schema
      },
    },
  ])(
    '$name: gives way and goes in later',
    async ({ step, before, held, done }) => {
      await before()
      log.length = 0
      const holder = await hold(held)
      const migration = run({ steps: [step()], patience: { lockTimeoutMs: 200 } })

      await refused()
      await holder.release()
      await migration

      expect(await done()).toBe(true)
    },
    30_000,
  )
})
