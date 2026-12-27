import type { MigrationStep } from '../../migrate/index.ts'
import { SCHEMA_NAME } from './schema.ts'

const table = (name: string): string => `${SCHEMA_NAME}.${name}`

const INSTALL = `
  create schema ${SCHEMA_NAME};
  create table ${table('links')} (
    person text primary key,
    chat text not null,
    linked_at timestamptz not null default now(),
    username text,
    first_name text,
    delivered_at timestamptz,
    blocked_at timestamptz,
    tried_at timestamptz
  );
  create index on ${table('links')} (chat);
  create table ${table('invites')} (
    person text primary key,
    token text not null unique,
    expires_at timestamptz not null
  );
  create table ${table('updates')} (
    id bigint primary key,
    received_at timestamptz not null default now()
  );
`

/** Migrator step: installs the tables of connected chats. `appRole` is the role of the pods when it is not the migrator's: it gets only
 *  reading and writing of rows. */
export function telegramSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'telegram',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${table('links')}) is not null as installed`
      if (found?.installed !== true) {
        await client.begin((sql) => sql.unsafe(INSTALL))
        log('schema installed')
      }
      if (appRole === undefined) return
      await client`grant usage on schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
      await client`grant select, insert, update, delete on all tables in schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
    },
  }
}
