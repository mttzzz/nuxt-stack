import type { MigrationStep } from '../migrate/index.ts'
import { SCHEMA_NAME, TABLE_NAME } from './table.ts'

const TABLE = `${SCHEMA_NAME}.${TABLE_NAME}`

const INSTALL = `
  create schema ${SCHEMA_NAME};
  create table ${TABLE} (
    name text primary key,
    told jsonb not null
  );
`

/**
 * Migrator step: creates the table of previous answers for `runChecks`, owned by the migrator role. `appRole` is the pods' role, if it is a
 * different role: it is granted only reading and writing rows.
 */
export function checksSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'checks',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${TABLE}) is not null as installed`
      if (found?.installed === true) log('схема актуальна')
      else {
        await client.begin((sql) => sql.unsafe(INSTALL))
        log('схема установлена')
      }
      if (appRole === undefined) return
      await client`grant usage on schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
      await client`grant select, insert, update on ${client(TABLE)} to ${client(appRole)}`
    },
  }
}
