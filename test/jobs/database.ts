import postgres from 'postgres'

import { pgBossSchema } from '../../src/jobs/migrate.ts'
import { until } from './until.ts'

/* Своя база на каждый файл тестов: файлы идут параллельно, а схему pgboss каждый ставит и сносит сам. Имя с хвостом `_w<N>` движок
   дорожек убирает вместе с ней. Занятые номера: 71–74 и 77–81 — `test/jobs`, 75 — `test/migrate`, 76 и 120–121 — `test/access`,
   82–83 — `test/sessions`, 84–85 — `test/operations`, 86–88 — `test/lists`, 97–98 — `test/uploads`,
   89–91 — `test/tables`, 92 — `test/better-auth`, 93 — `test/flows`, 94 — `test/test-kit`, 95 — `test/people`, 110–114 — `test/checks`. */

export interface TestDatabase {
  url: string
  /** Соединение для проверок: два, чтобы одно могло держать транзакцию. */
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

/** Схема с нуля: прошлый прогон мог оставить задачи и расписания. */
export async function reinstallPgBossSchema(database: TestDatabase): Promise<void> {
  await dropPgBossSchema(database)
  await pgBossSchema({ name: 'test' }).run(database.client, () => {})
}

export async function stateOf({ client }: TestDatabase, id: string | null): Promise<string | undefined> {
  const [row] = await client<Array<{ state: string }>>`select state from pgboss.job where id = ${id}`
  return row?.state
}

/** Сколько соединений держит шина с этим именем. */
export async function connections({ client }: TestDatabase, name: string): Promise<number> {
  const rows = await client`
    select 1 from pg_stat_activity
    where datname = current_database() and application_name = ${`${name}:pgboss`}`
  return rows.length
}

/** Ждёт, пока шина их не закроет: сервер узнаёт об этом чуть позже неё. */
export function disconnected(database: TestDatabase, name: string): Promise<true> {
  return until(`закрытие соединений ${name}`, async () =>
    (await connections(database, name)) === 0 ? true : undefined,
  )
}

/** Ждёт, пока задача не дойдёт до состояния. */
export function reaches(database: TestDatabase, id: string | null, state: string): Promise<true> {
  return until(`задача ${String(id)}: ${state}`, async () =>
    (await stateOf(database, id)) === state ? true : undefined,
  )
}
