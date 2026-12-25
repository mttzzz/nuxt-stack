import type { MigrationStep } from '../migrate/index.ts'
import { SCHEMA_NAME, TABLE_NAME } from './schema.ts'

const TABLE = `${SCHEMA_NAME}.${TABLE_NAME}`

const INSTALL = `
  create schema ${SCHEMA_NAME};
  create table ${TABLE} (
    user_id text not null,
    route text not null,
    key text not null,
    body_length bigint,
    boundary_length integer not null,
    body_hash text,
    state text not null,
    result jsonb,
    failure jsonb,
    heartbeat_at timestamptz not null default now(),
    created_at timestamptz not null default now(),
    primary key (user_id, route, key)
  );
  create index on ${TABLE} (created_at);
`

/**
 * Migrator step: installs the schema of operation keys, owned by the migrator role. `appRole` is the role of
 * the pods, if it is a different role: it is granted only reading and writing rows.
 */
export function operationsSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'operations',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${TABLE}) is not null as installed`
      /* Only when the table is missing: `create index if not exists` takes a table lock even when there is nothing
         to build; it would queue behind a long transaction with a key and stop all writes after itself. */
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
