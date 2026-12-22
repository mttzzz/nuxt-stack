import type { SQL } from 'bun'
import { getConstructionPlans, getMigrationPlans, PgBoss } from 'pg-boss'
/* Версия схемы, которую ждёт установленный pg-boss. JSON вкладывается в бандл мигратора, поэтому node_modules ему не нужны, а
   бамп pg-boss не требует правок здесь. */
import pgBossPackage from 'pg-boss/package.json' with { type: 'json' }
import type postgres from 'postgres'

import type { MigrationStep } from '../migrate/index.ts'
import { openBusPool, PGBOSS_SCHEMA_NAME } from './connection.ts'

const SCHEMA_VERSION = pgBossPackage.pgboss.schema

/** Проверяет, что шина поднимется на этом адресе. Bun.SQL и postgres.js разбирают один и тот же URL по-своему, и адрес,
 *  который мигратор принял, а шина нет, обнаружился бы уже после миграций — на неготовом поде. */
async function probeBusPool(url: string, name: string): Promise<void> {
  let pool: SQL | undefined
  try {
    /* Часть адресов Bun.SQL отвергает уже при создании пула. */
    pool = openBusPool(url, name)
    await pool`select 1`
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`проба пула шины не прошла, на этом адресе шина не поднимется: ${reason}`, { cause: error })
  } finally {
    await pool?.close({ timeout: 5 })
  }
}

/* План обновления — транзакция `BEGIN; … COMMIT;`, а за ней `CREATE INDEX CONCURRENTLY`, которым в транзакции жить нельзя. */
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

/* План открывает BEGIN сам, а postgres.js пускает его только на зарезервированном соединении. Упавший план оставляет соединение
   в оборванной транзакции: откат — до возврата в пул. */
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

/* Операторы после транзакции: по одному, `fromAsync` ждёт каждый. */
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

/* Схема версии 0 — «не установлена». */
async function readVersion(client: postgres.Sql): Promise<number> {
  const [table] = await client<Array<{ installed: boolean }>>`
    select to_regclass(${`${PGBOSS_SCHEMA_NAME}.version`}) is not null as installed`
  if (table?.installed !== true) return 0
  const [row] = await client<Array<{ version: number }>>`select version from ${client(PGBOSS_SCHEMA_NAME)}.version`
  if (row === undefined) throw new Error(`таблица ${PGBOSS_SCHEMA_NAME}.version пуста: схема создана не до конца`)
  return row.version
}

/* Версия записана уже в транзакции плана, поэтому после обрыва на индексах следующий прогон видит «актуальную» схему. Чтобы он
   не спрятал пропажу, индексы сверяются каждый раз — сверкой самого pg-boss. Остаток его же перестройки (`…_ccnew`) в неё не
   входит. Отдаёт, сколько индексов достроено. */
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

  /* `definition` из сверки не годится: в ней нет приведений типов. Операторы — из плана «с нуля»: в его хвосте все индексы,
     которые обновления строят вне транзакции, а обрыв мог оставить недостроенными только их. */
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
    /* Недействительный индекс `CREATE … IF NOT EXISTS` счёл бы существующим. */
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
  /* Откат образа: pg-boss работает и на более новой схеме. */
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

/** Шаг мигратора: до миграций проверяет пул шины, после них приводит схему pg-boss к версии установленного пакета — ставит с
 *  нуля, обновляет или достраивает индексы, на которых оборвалось прошлое обновление. `name` — то же, что у `createJobs`. */
export function pgBossSchema({ name }: { name: string }): MigrationStep {
  return {
    name: 'pgboss',
    before: (url) => probeBusPool(url, name),
    run: async (client, log) => {
      log(`схема ${STATE_TEXT[await ensureSchema(client)]}`)
    },
  }
}
