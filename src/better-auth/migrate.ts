import type { MigrationStep } from '../migrate/index.ts'
import { SCHEMA_NAME, TABLE_NAME } from './code-quota-table.ts'

const TABLE = `${SCHEMA_NAME}.${TABLE_NAME}`

const INSTALL = `
  create schema if not exists ${SCHEMA_NAME};
  create table ${TABLE} (
    key text primary key,
    count integer not null,
    expires_at timestamptz not null
  );
  create index on ${TABLE} (expires_at);
`

/**
 * Migrator step: creates the email limit table for `createCodeQuota({ db })`, the owner is the migrator role.
 * `appRole` is the pods' role, if that is a different role: it is granted only reading and writing rows.
 */
export function codeQuotaSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'code-quota',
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
      await client`grant select, insert, update, delete on ${client(TABLE)} to ${client(appRole)}`
    },
  }
}
