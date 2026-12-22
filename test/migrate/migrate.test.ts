import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getRollbackPlans } from 'pg-boss'
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { migrate, type MigrationStep } from '../../src/migrate/index.ts'
import { openTestDatabase, reinstallPgBossSchema } from '../jobs/database.ts'

/* Мигратор целиком, как в Job выкатки: настоящий Postgres, настоящие миграции drizzle, бандл в один файл. */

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

/* Второй мигратор дошёл до лока и ждёт. */
async function secondWaits(): Promise<void> {
  const waiting = await client`
    select 1 from pg_locks where locktype = 'advisory' and not granted
    and database = (select oid from pg_database where datname = current_database())`
  if (waiting.length > 0) return
  await Bun.sleep(10)
  return secondWaits()
}

describe('порядок и лок', () => {
  /* Без лока оба применили бы один SQL: «relation already exists», и Job выкатки упал бы. */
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
    /* Ждал ровно один: по этой строке в журнале Job видно, почему он стоит. */
    expect(log.filter((line) => line.includes('жду'))).toEqual(['[migrate] базу уже мигрирует другой процесс, жду его'])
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

/* Лок держит открытую транзакцию на соседнем соединении. Если она держит и снапшот, CREATE INDEX CONCURRENTLY обновления ждёт её,
   то есть собственный мигратор, — Job висит до своего срока. */
it('схему pg-boss прошлой версии обновляет под общим локом, не ожидая самого себя', async () => {
  await reinstallPgBossSchema(database)
  const connection = await client.reserve()
  await connection.unsafe(getRollbackPlans('pgboss', pgBossPackage.pgboss.schema))
  connection.release()

  await run({ steps: [pgBossSchema({ name: 'test' })] })

  expect(log).toEqual(['[migrate] миграции drizzle применены', '[migrate] pgboss: схема обновлена'])
}, 20_000)

/* Собирает вход мигратора в один файл; `requested` — чужие пакеты, которые понадобились сборке. */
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

/* Каталог — вне чекаута, и докачивать недостающее Bun запрещено: пакеты взять неоткуда. */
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
