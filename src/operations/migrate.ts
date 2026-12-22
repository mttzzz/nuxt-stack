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
 * Шаг мигратора: ставит схему ключей операций, владелец — роль мигратора. `appRole` — роль подов, если это другая роль: ей даются
 * только чтение и запись строк.
 */
export function operationsSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'operations',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${TABLE}) is not null as installed`
      /* Только когда таблицы нет: `create index if not exists` берёт лок таблицы и тогда, когда строить нечего, — он встал бы в
         очередь за долгой транзакцией с ключом и остановил бы все записи после себя. */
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
