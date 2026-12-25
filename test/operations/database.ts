import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { operationsSchema } from '../../src/operations/migrate.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'

export interface OperationsTestDatabase extends TestDatabase {
  /** The app's pool: waiting repeats hold connections, hence there are several. */
  pool: postgres.Sql
  db: PostgresJsDatabase
  close: () => Promise<void>
}

/** A database with a fresh operation-key schema. */
export async function openOperationsDatabase(number: number): Promise<OperationsTestDatabase> {
  const database = await openTestDatabase(number)
  await database.client`set client_min_messages = warning`
  await database.client`drop schema if exists nuxt_stack_operations cascade`
  await operationsSchema().run(database.client, () => undefined)
  const pool = postgres(database.url, { max: 10, prepare: false, onnotice: () => {} })
  return {
    ...database,
    pool,
    db: drizzle({ client: pool }),
    async close() {
      await Promise.all([pool.end({ timeout: 5 }), database.client.end({ timeout: 5 })])
    },
  }
}
