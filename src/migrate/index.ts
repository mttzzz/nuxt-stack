import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate as applyDrizzle } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

import { type Marked, type Patience, retrying, setPatience } from './patience.ts'

export { type Patience, patiently } from './patience.ts'

/* Migrator: the rollout Job before the pods are updated, applying migrations in the lane and the test stack.
   Bundled into a single file with `bun build --target=bun`. pg-boss is not mentioned here, otherwise a project
   without it would not build: its schema is set up by the `./jobs/migrate` step. */

type Log = (line: string) => void

export interface MigrationStep {
  /** Prefix of the step's lines in the log. */
  name: string
  /** Before migrations: an exception stops the rollout before any table has changed. */
  before?: (url: string, log: Log) => Promise<void>
  /** `run` goes before the drizzle migrations: they move rows into what it sets up. `{ ...voiceSchema(), isFirst: true }`. */
  isFirst?: boolean
  /** Runs after every other step, wherever it stands in the list. */
  isLast?: boolean
  /** After migrations, or before them with `isFirst`. The client is a single connection; the step opens transactions itself, with `patiently` those that want a table
   *  in use. */
  run: (client: postgres.Sql, log: Log) => Promise<void>
}

export interface MigrateOptions {
  /** Defaults to `POSTGRES_URL`. */
  url?: string
  /** drizzle migrations directory relative to the working directory, `./drizzle` by default. */
  drizzleFolder?: string
  steps?: readonly MigrationStep[]
  /** Once the lock is released: seeds and other things that are safe under a parallel run. */
  after?: (client: postgres.Sql, log: Log) => Promise<void>
  /** Advisory lock key: an integer different from the other locks of this database. */
  lockKey?: number
  /** How the transactions of the migrations wait for a table in use: they give the lock up soon and are made again. `false` waits as long
   *  as it takes, and everybody else behind it. */
  patience?: Patience | false
  log?: Log
}

const connect = (url: string): postgres.Sql => postgres(url, { max: 1, prepare: false, onnotice: () => {} })

const writeLine: Log = (line) => {
  process.stdout.write(`${line}\n`)
}

/* Drizzle applies all pending migrations and their records in one transaction: refused a lock, the whole pass leaves nothing and is made
   again. */
async function applyPatiently(client: postgres.Sql, migrationsFolder: string): Promise<void> {
  const database = drizzle({ client })
  const transaction = database.transaction.bind(database)
  await retrying(client, (mark) => {
    database.transaction = (work, config) =>
      transaction(async (tx) => {
        await mark((query) => tx.execute<Marked & Record<string, unknown>>(sql.raw(query)))
        return work(tx)
      }, config)
    return applyDrizzle(database, { migrationsFolder })
  })
}

/** Brings the database to the state of the code under one lock: the steps' `before`, the `run` of those that are first, drizzle migrations, the
 *  `run` of the others; then `after`.
 *
 *  The lock is needed because the drizzle migrator does not take its own: the Job of a failed rollout, its pod still
 *  alive, and the Job of the next one would apply the same SQL twice. */
export async function migrate({
  url = process.env.POSTGRES_URL,
  drizzleFolder = './drizzle',
  steps = [],
  after,
  lockKey = 7_020_261_126,
  patience = {},
  log: write = writeLine,
}: MigrateOptions = {}): Promise<void> {
  if (!url) throw new Error('не задан адрес базы: переменная POSTGRES_URL или опция url')
  const log: Log = (line) => write(`[migrate] ${line}`)
  const logOf =
    (step: MigrationStep): Log =>
    (line) =>
      log(`${step.name}: ${line}`)

  /* The lock is held by an open transaction, and migrations open their own, hence two connections. */
  const lockClient = connect(url)
  const client = connect(url)
  setPatience(client, patience, { log, connect: () => connect(url) })
  try {
    await lockClient.begin(async (lock) => {
      /* The lock is transaction-level: a session-level one under PgBouncer in transaction mode would outlive the client on
         the server connection, and the next migrator would wait for it forever. A query without parameters goes over the
         simple protocol: the portal of a parameterized query keeps the snapshot until the end of the transaction, and
         `CREATE INDEX CONCURRENTLY` on the neighboring connection would wait for its own migrator. */
      const [attempt] = await lock.unsafe<Array<{ locked: boolean }>>(
        `select pg_try_advisory_xact_lock(${String(lockKey)}) as locked`,
      )
      if (attempt?.locked !== true) {
        log('базу уже мигрирует другой процесс, жду его')
        await lock.unsafe(`select pg_advisory_xact_lock(${String(lockKey)})`)
      }

      /* `fromAsync` starts the next step when the previous one has finished. */
      await Array.fromAsync(steps, (step) => step.before?.(url, logOf(step)))
      const run = (chosen: readonly MigrationStep[]) => Array.fromAsync(chosen, (step) => step.run(client, logOf(step)))
      await run(steps.filter(({ isFirst }) => isFirst))
      await applyPatiently(client, drizzleFolder)
      log('миграции drizzle применены')
      const others = steps.filter(({ isFirst }) => !isFirst)
      await run(others.toSorted((one, other) => Number(one.isLast ?? false) - Number(other.isLast ?? false)))
    })
    await after?.(client, log)
  } finally {
    await Promise.all([lockClient.end({ timeout: 5 }), client.end({ timeout: 5 })])
  }
}
