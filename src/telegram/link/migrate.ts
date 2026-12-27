import type postgres from 'postgres'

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
  create table ${table('marks')} (
    what text primary key,
    at timestamptz not null default now()
  );
`

/* Once each. The chats of the portal's own column are copied at the first run; what the pods of before have changed meanwhile is taken
   from the column once more at the first run after a pod with this code has served: they are gone by then. */
async function moveChats(client: postgres.Sql, from: string, log: (line: string) => void): Promise<void> {
  const rows = await client<Array<{ what: string }>>`select what from ${client(table('marks'))}`
  const done = new Set(rows.map(({ what }) => what))
  const isSecond = done.has('copied')
  if (isSecond && (!done.has('served') || done.has('reconciled'))) return
  await client.begin(async (sql) => {
    const old = sql`select person::text as person, chat::text as chat from (${sql.unsafe(from)}) as found`
    if (isSecond) {
      await sql`
        delete from ${sql(table('links'))} l using (${old}) o
        where l.person = o.person and l.chat is distinct from o.chat`
    }
    await sql`
      insert into ${sql(table('links'))} (person, chat)
      select person, chat from (${old}) o where chat ~ '^-?[1-9][0-9]*$'
      on conflict (person) do nothing`
    await sql`insert into ${sql(table('marks'))} (what) values (${isSecond ? 'reconciled' : 'copied'})`
  })
  log(isSecond ? 'chats brought to the column of the portal' : 'chats of the portal copied')
}

/**
 * Migrator step: installs the tables of connected chats. `appRole` is the role of the pods when it is not the migrator's: it gets only
 * reading and writing of rows.
 *
 * `from`: a select of `person` and `chat` (`null` where there is none) over every login, for a portal that has chats already, and whose
 * `save` goes on writing that column: `select id as person, telegram_id as chat from users`.
 */
export function telegramSchema({ appRole, from }: { appRole?: string; from?: string } = {}): MigrationStep {
  return {
    name: 'telegram',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass(${table('links')}) is not null as installed`
      if (found?.installed !== true) {
        await client.begin((sql) => sql.unsafe(INSTALL))
        log('schema installed')
      }
      if (from !== undefined) await moveChats(client, from, log)
      if (appRole === undefined) return
      await client`grant usage on schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
      await client`grant select, insert, update, delete on all tables in schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
    },
  }
}
