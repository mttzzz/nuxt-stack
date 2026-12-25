import type { SQL } from 'bun'
import { getConstructionPlans, getMigrationPlans, PgBoss } from 'pg-boss'
/* The schema version the installed pg-boss expects. The JSON is inlined into the migrator bundle, so it needs no node_modules, and
   a pg-boss bump requires no edits here. */
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }
import type postgres from 'postgres'

import type { MigrationStep } from '../migrate/index.ts'
import { openBusPool, PGBOSS_SCHEMA_NAME } from './connection.ts'

const SCHEMA_VERSION = pgBossPackage.pgboss.schema

/** Checks that the bus will start on this address. Bun.SQL and postgres.js each parse the same URL their own
 *  way, and an address the migrator accepted but the bus did not would surface only after the migrations, on a
 *  pod that is not ready. */
async function probeBusPool(url: string, name: string): Promise<void> {
  let pool: SQL | undefined
  try {
    /* Bun.SQL rejects some addresses already when the pool is created. */
    pool = openBusPool(url, name)
    await pool`select 1`
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`проба пула шины не прошла, на этом адресе шина не поднимется: ${reason}`, { cause: error })
  } finally {
    await pool?.close({ timeout: 5 })
  }
}

/* The upgrade plan is a `BEGIN; … COMMIT;` transaction followed by `CREATE INDEX CONCURRENTLY`, which cannot run inside a transaction. */
function splitPlan(plan: string): { transaction: string; concurrent: string[] } {
  const commit = plan.lastIndexOf('COMMIT;')
  if (commit === -1) throw new Error('в плане обновления pg-boss нет COMMIT: формат плана изменился')
  const end = commit + 'COMMIT;'.length
  return {
    transaction: plan.slice(0, end),
    concurrent: plan
      .slice(end)
      .split(/;\s*(?:\n|$)/u)
      .map((statement) => statement.trim())
      .filter((statement) => statement !== ''),
  }
}

/* The plan issues BEGIN itself, and postgres.js allows that only on a reserved connection. A failed plan leaves
   the connection in an aborted transaction: roll back before returning it to the pool. */
async function runTransaction(client: postgres.Sql, transaction: string): Promise<void> {
  const connection = await client.reserve()
  try {
    await connection.unsafe(transaction)
  } catch (error) {
    await connection.unsafe('rollback').catch(() => undefined)
    throw error
  } finally {
    connection.release()
  }
}

/* Statements after the transaction: one at a time, `fromAsync` awaits each. */
async function runInOrder(client: postgres.Sql, statements: string[]): Promise<void> {
  try {
    await Array.fromAsync(statements, (statement) => client.unsafe(statement))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`индекс схемы ${PGBOSS_SCHEMA_NAME} не построился: ${reason}. Повторная миграция его достроит`, {
      cause: error,
    })
  }
}

/* Schema version 0 means "not installed". */
async function readVersion(client: postgres.Sql): Promise<number> {
  const [table] = await client<Array<{ installed: boolean }>>`
    select to_regclass(${`${PGBOSS_SCHEMA_NAME}.version`}) is not null as installed`
  if (table?.installed !== true) return 0
  const [row] = await client<Array<{ version: number }>>`select version from ${client(PGBOSS_SCHEMA_NAME)}.version`
  if (row === undefined) throw new Error(`таблица ${PGBOSS_SCHEMA_NAME}.version пуста: схема создана не до конца`)
  return row.version
}

/* The version is already written in the plan's transaction, so after a failure on the indexes the next run sees
   an "up-to-date" schema. So that it does not hide the loss, the indexes are verified every time, using pg-boss's
   own check. Leftovers of pg-boss's own index rebuild (`…_ccnew`) are not covered by that check. Returns how many
   indexes were built to complete the schema. */
async function repairIndexes(client: postgres.Sql): Promise<number> {
  const boss = new PgBoss({
    schema: PGBOSS_SCHEMA_NAME,
    db: { executeSql: async (text) => ({ rows: await client.unsafe(text) }) },
  })
  const { missing, invalid, mismatched } = await boss.detectSchemaDrift()
  if (mismatched.length > 0) {
    const names = mismatched.map((index) => index.name).join(', ')
    throw new Error(`в схеме ${PGBOSS_SCHEMA_NAME} индексы другой формы: ${names}. Удалить их и повторить миграцию`)
  }

  /* `definition` from the check is unusable: it has no type casts. The statements come from the "from scratch"
     plan: its tail has all the indexes that upgrades build outside a transaction, and only those could have been
     left unbuilt by an interruption. */
  const { concurrent } = splitPlan(getMigrationPlans(PGBOSS_SCHEMA_NAME, 0))
  const broken = [...missing, ...invalid].map(({ name }) => {
    const statement = concurrent.findLast((candidate) => candidate.includes(` ${name} ON `))
    if (statement === undefined) {
      throw new Error(`в схеме ${PGBOSS_SCHEMA_NAME} нет индекса ${name}, и план обновления его не строит`)
    }
    return { name, statement }
  })
  await runInOrder(
    client,
    /* `CREATE … IF NOT EXISTS` would treat an invalid index as existing. */
    broken.flatMap(({ name, statement }) => [
      `drop index concurrently if exists ${PGBOSS_SCHEMA_NAME}.${name}`,
      statement,
    ]),
  )
  return broken.length
}

type SchemaState = 'installed' | 'upgraded' | 'repaired' | 'current' | 'newer'

async function ensureSchema(client: postgres.Sql): Promise<SchemaState> {
  const version = await readVersion(client)
  /* Image rollback: pg-boss works on a newer schema too. */
  if (version > SCHEMA_VERSION) return 'newer'
  if (version === 0) {
    await runTransaction(client, getConstructionPlans(PGBOSS_SCHEMA_NAME))
    return 'installed'
  }
  if (version < SCHEMA_VERSION) {
    const { transaction, concurrent } = splitPlan(getMigrationPlans(PGBOSS_SCHEMA_NAME, version))
    await runTransaction(client, transaction)
    await runInOrder(client, concurrent)
  }
  const repaired = await repairIndexes(client)
  if (version < SCHEMA_VERSION) return 'upgraded'
  return repaired > 0 ? 'repaired' : 'current'
}

const STATE_TEXT: Record<SchemaState, string> = {
  installed: 'установлена',
  upgraded: 'обновлена',
  repaired: 'достроена после обрыва',
  current: 'актуальна',
  newer: 'новее пакета, не тронута',
}

/** Migrator step: checks the bus pool before the migrations; after them brings the pg-boss schema to the version
 *  of the installed package: installs it from scratch, upgrades it, or builds the indexes on which the previous
 *  upgrade broke off. `name` is the same as in `createJobs`. */
export function pgBossSchema({ name }: { name: string }): MigrationStep {
  return {
    name: 'pgboss',
    before: (url) => probeBusPool(url, name),
    run: async (client, log) => {
      log(`схема ${STATE_TEXT[await ensureSchema(client)]}`)
    },
  }
}
