import type { MigrationStep } from '../migrate/index.ts'
import { operationsSchema } from '../operations/migrate.ts'
import { SCHEMA_NAME, TABLE_NAME } from './schema.ts'

const TABLE = `${SCHEMA_NAME}.${TABLE_NAME}`

/* Внешних ключей нет намеренно: удаление человека стёрло бы строку раньше уборки, и файл остался бы без следа. */
const INSTALL = `
  create schema ${SCHEMA_NAME};
  create table ${TABLE} (
    key text primary key,
    purpose text not null,
    target text not null,
    user_id text not null,
    name text not null,
    type text not null,
    size bigint not null,
    expires_at timestamptz not null
  );
  create index on ${TABLE} (expires_at);
`

/**
 * Шаг мигратора: ставит таблицу билетов и схему ключей операций, на которой держится повтор записи. `appRole` — роль подов, если это не
 * роль мигратора: ей даются только чтение и запись строк.
 */
export function uploadsSchema({ appRole }: { appRole?: string } = {}): MigrationStep {
  return {
    name: 'uploads',
    async run(client, log) {
      await operationsSchema({ appRole }).run(client, log)
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${TABLE}) is not null as installed`
      if (found?.installed !== true) {
        await client.begin((sql) => sql.unsafe(INSTALL))
        log('схема установлена')
      }
      if (appRole === undefined) return
      await client`grant usage on schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
      await client`grant select, insert, update, delete on ${client(TABLE)} to ${client(appRole)}`
    },
  }
}
