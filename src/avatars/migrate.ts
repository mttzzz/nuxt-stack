import type { MigrationStep } from '../migrate/index.ts'
import { SCHEMA_NAME } from './schema.ts'

const table = (name: string): string => `${SCHEMA_NAME}.${name}`

/* `storage external`: a WebP does not get smaller, so Postgres does not try. */
const INSTALL = `
  create schema ${SCHEMA_NAME};
  create table ${table('images')} (
    hash text primary key,
    small bytea not null,
    large bytea not null,
    dropped_at timestamptz
  );
  alter table ${table('images')} alter column small set storage external, alter column large set storage external;
  create index on ${table('images')} (dropped_at) where dropped_at is not null;
  create table ${table('owners')} (
    owner text primary key,
    hash text references ${table('images')},
    chosen boolean not null,
    source text,
    is_public boolean not null,
    changed_at timestamptz not null default now(),
    check (hash is not null or chosen)
  );
  create index on ${table('owners')} (hash);
`

/** Migrator step: installs the tables of pictures. `appRole` is the role of the pods when it is not the migrator's: it gets only reading
 *  and writing of rows. */
export function avatarsSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'avatars',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${table('owners')}) is not null as installed`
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
