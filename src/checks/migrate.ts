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
 * Шаг мигратора: ставит таблицу прошлых ответов для `runChecks`, владелец — роль мигратора. `appRole` — роль подов, если это другая роль: ей
 * даются только чтение и запись строк.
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
