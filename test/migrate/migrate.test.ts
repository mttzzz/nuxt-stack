import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getRollbackPlans } from 'pg-boss'
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { migrate, type MigrationStep } from '../../src/migrate/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { openTestDatabase, reinstallPgBossSchema } from '../jobs/database.ts'

/* The whole migrator, as in the rollout Job: real Postgres, real drizzle migrations, a single-file bundle. */

const database = await openTestDatabase(75)
const { client, url } = database

let folder = ''
const log: string[] = []
const run = (options: { steps?: MigrationStep[]; after?: () => Promise<void> } = {}): Promise<void> =>
  migrate({ url, drizzleFolder: join(folder, 'drizzle'), log: (line) => log.push(line), ...options })

beforeEach(async () => {
  log.length = 0
  folder = await mkdtemp(join(tmpdir(), 'migrate-'))
  const migration = join(folder, 'drizzle', '20260101000000_init')
  await mkdir(migration, { recursive: true })
  await writeFile(join(migration, 'migration.sql'), 'create table notes (id int primary key);')
  await client`drop schema if exists drizzle cascade`
  await client`drop table if exists notes`
})
afterEach(() => rm(folder, { recursive: true, force: true }))
afterAll(() => client.end())

const notesExist = async (): Promise<boolean> =>
  (await client<Array<{ found: boolean }>>`select to_regclass('notes') is not null as found`)[0]?.found === true

/* The second migrator has reached the lock and is waiting. */
async function secondWaits(): Promise<void> {
  const waiting = await client`
    select 1 from pg_locks where locktype = 'advisory' and not granted
    and database = (select oid from pg_database where datname = current_database())`
  if (waiting.length > 0) return
  await Bun.sleep(10)
  return secondWaits()
}

describe('порядок и лок', () => {
  /* Without the lock both would apply the same SQL: "relation already exists", and the rollout Job would fail. */
  it('два мигратора разом: второй ждёт первого целиком, и миграция применяется один раз', async () => {
    const events: string[] = []
    const step = (name: string, before: () => Promise<void>): MigrationStep => ({
      name,
      async before() {
        events.push(`${name}: до миграций`)
        await before()
      },
      async run() {
        events.push(`${name}: после миграций, таблица ${String(await notesExist())}`)
      },
    })
    const firstHoldsLock = Promise.withResolvers<void>()

    const first = run({
      steps: [
        step('первый', () => {
          firstHoldsLock.resolve()
          return secondWaits()
        }),
      ],
    })
    await firstHoldsLock.promise
    await Promise.all([first, run({ steps: [step('второй', async () => {})] })])

    expect(events).toEqual([
      'первый: до миграций',
      'первый: после миграций, таблица true',
      'второй: до миграций',
      'второй: после миграций, таблица true',
    ])
    /* Exactly one waited: this line in the Job log shows why it is standing still. */
    expect(log.filter((line) => line.includes('жду'))).toEqual(['[migrate] базу уже мигрирует другой процесс, жду его'])
  })

  it('a step that is first runs before the migrations, which may use what it sets up, and after every `before`', async () => {
    const seen: string[] = []
    const step = (name: string, options: Partial<MigrationStep> = {}): MigrationStep => ({
      name,
      before: async () => void seen.push(`${name}: before`),
      run: async () => void seen.push(`${name}: ${String(await notesExist())}`),
      ...options,
    })
    await run({ steps: [step('last', { isLast: true }), step('usual'), step('first', { isFirst: true })] })
    expect(seen).toEqual([
      'last: before',
      'usual: before',
      'first: before',
      'first: false',
      'usual: true',
      'last: true',
    ])
  })

  it('отказ шага до миграций не меняет в базе ничего', async () => {
    const steps: MigrationStep[] = [
      { name: 'проба', before: () => Promise.reject(new Error('адрес не подходит')), run: async () => {} },
    ]

    await expect(run({ steps })).rejects.toThrow('адрес не подходит')
    expect(await notesExist()).toBe(false)
  })

  it('`after` идёт, когда лок отпущен: параллельный мигратор его уже не ждёт', async () => {
    let ran = false

    await run({
      after: async () => {
        await run()
        ran = true
      },
    })

    expect(ran).toBe(true)
  })

  it('адреса нет — понятная ошибка', async () => {
    const saved = process.env.POSTGRES_URL
    delete process.env.POSTGRES_URL
    try {
      await expect(migrate()).rejects.toThrow('не задан адрес базы: переменная POSTGRES_URL')
    } finally {
      process.env.POSTGRES_URL = saved
    }
  })
})

describe('live messages', () => {
  const NAMES = [
    'KUBERNETES_SERVICE_HOST',
    'HOSTSTACK_DB_BASE',
    'NODE_ENV',
    'NUXT_TEST_MODE',
    'SENTRY_DISABLED',
    'REALTIME_GATE_URL',
    'REALTIME_GATE_KEY',
  ]
  const saved = NAMES.map((name) => [name, process.env[name]] as const)
  const setEnv = (values: Record<string, string | undefined>): void => {
    for (const name of NAMES) {
      if (values[name] === undefined) delete process.env[name]
      else process.env[name] = values[name]
    }
  }
  afterEach(async () => {
    setEnv(Object.fromEntries(saved))
    await client`drop schema if exists nuxt_stack_realtime cascade`
  })
  const pod = { KUBERNETES_SERVICE_HOST: '10.0.0.1' }
  const gate = { REALTIME_GATE_URL: 'http://gate.example.com', REALTIME_GATE_KEY: 'k' }
  const isInstalled = async (): Promise<boolean> =>
    (await client`select from pg_namespace where nspname = 'nuxt_stack_realtime'`).length > 0

  it.each([
    ['REALTIME_GATE_URL', { REALTIME_GATE_KEY: 'k' }],
    ['REALTIME_GATE_KEY', { REALTIME_GATE_URL: gate.REALTIME_GATE_URL }],
  ])('a deployed migrator without %s stops before the migrations', async (name, own) => {
    setEnv({ ...pod, ...own })
    await expect(run({ steps: [realtimeSchema()] })).rejects.toThrow(name)
    expect([await notesExist(), await isInstalled()]).toEqual([false, false])
  })

  it.each([
    ['a deployed one with both', { ...pod, ...gate }],
    ['one of a test or of a lane without either', { ...pod, HOSTSTACK_DB_BASE: 'x' }],
  ])('%s goes on', async (_name, env) => {
    setEnv(env)
    await run({ steps: [realtimeSchema()] })
    expect([await notesExist(), await isInstalled()]).toEqual([true, true])
  })
})

/* The lock keeps a transaction open on a neighboring connection. If that transaction also holds a snapshot,
   the update's CREATE INDEX CONCURRENTLY waits for it, that is, for its own migrator, and the Job hangs until
   its deadline. */
it('схему pg-boss прошлой версии обновляет под общим локом, не ожидая самого себя', async () => {
  await reinstallPgBossSchema(database)
  const connection = await client.reserve()
  await connection.unsafe(getRollbackPlans('pgboss', pgBossPackage.pgboss.schema))
  connection.release()

  await run({ steps: [pgBossSchema({ name: 'test' })] })

  expect(log).toEqual(['[migrate] миграции drizzle применены', '[migrate] pgboss: схема обновлена'])
}, 20_000)

/* Bundles the migrator entry point into one file; `requested`: third-party packages the build needed. */
async function bundle(entry: string): Promise<{ file: string; requested: Set<string> }> {
  const requested = new Set<string>()
  const source = join(import.meta.dirname, `.entry-${crypto.randomUUID()}.ts`)
  await writeFile(source, entry)
  try {
    const { outputs } = await Bun.build({
      entrypoints: [source],
      target: 'bun',
      outdir: folder,
      naming: 'migrate.mjs',
      plugins: [
        {
          name: 'requested',
          setup(build) {
            build.onResolve({ filter: /^[^./]/u }, ({ path }) => {
              requested.add(path)
              return undefined
            })
          },
        },
      ],
    })
    expect(outputs).toHaveLength(1)
  } finally {
    await rm(source)
  }
  return { file: join(folder, 'migrate.mjs'), requested }
}

/* The directory is outside the checkout, and Bun is forbidden to fetch what is missing: there is
   nowhere to get packages from. */
async function runBundle(file: string, env: Record<string, string>) {
  const job = Bun.spawn([process.execPath, '--no-install', file], {
    cwd: folder,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([
    job.exited,
    new Response(job.stdout).text(),
    new Response(job.stderr).text(),
  ])
  return { code, stdout, stderr }
}

describe('бандл `bun build --target=bun`', () => {
  it('запускается без node_modules: применяет миграции и ставит схему pg-boss', async () => {
    await client`drop schema if exists pgboss cascade`
    const { file } = await bundle(`
      import { pgBossSchema } from '../../src/jobs/migrate.ts'
      import { migrate } from '../../src/migrate/index.ts'
      await migrate({ steps: [pgBossSchema({ name: 'test' })] })
    `)

    const { code, stdout, stderr } = await runBundle(file, { POSTGRES_URL: url })

    expect({ code, stderr }).toEqual({ code: 0, stderr: '' })
    expect(stdout).toContain('[migrate] pgboss: схема установлена')
    expect(await notesExist()).toBe(true)
    const [row] = await client<Array<{ version: number }>>`select version from pgboss.version`
    expect(row?.version).toBe(pgBossPackage.pgboss.schema)
  }, 60_000)

  it('проекту без pg-boss он не нужен и для сборки', async () => {
    const { requested } = await bundle(`
      import { migrate } from '../../src/migrate/index.ts'
      await migrate()
    `)

    expect(requested).toContain('postgres')
    expect([...requested].filter((name) => name.startsWith('pg'))).toEqual([])
  }, 60_000)

  it('отказ — ненулевой код и причина в журнале Job', async () => {
    const { file } = await bundle(`
      import { migrate } from '../../src/migrate/index.ts'
      await migrate({ url: 'postgres://user:password@127.0.0.1:1/db' })
    `)

    const { code, stderr } = await runBundle(file, {})

    expect(code).not.toBe(0)
    expect(stderr).toContain('ECONNREFUSED')
  }, 60_000)
})
