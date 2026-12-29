import { setTimeout as sleep } from 'node:timers/promises'

import { getColumns } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import type postgres from 'postgres'

import type { MigrationStep } from '../../migrate/index.ts'
import { isLockTimeout } from '../../postgres/sql-state.ts'
import { isDeployed } from '../../server/deployed.ts'
import { tables as telegramTables } from '../../telegram/link/live.ts'
import { tables as voiceTables } from '../../voice/live.ts'
import { gateFromEnv } from '../gate-client.ts'
import { LOG, READER, SCHEMA_NAME, SERVER } from './schema.ts'
import { everyOwnerOf, type Tables, type Watched, watchedOf } from './tables.ts'
import { addressOf, bodyOf, createFunction, functionOf, ownerColumnsOf, quoted, TRIGGERS } from './triggers.ts'

const INSTALL = `
  create schema ${SCHEMA_NAME};
  create table ${LOG} (
    tx xid8 not null default pg_current_xact_id(),
    tab text not null,
    rows jsonb,
    at timestamptz not null default clock_timestamp()
  );
  create index on ${LOG} (tx);
  create table ${READER} (
    one boolean primary key default true check (one),
    cursor pg_snapshot not null default pg_current_snapshot(),
    saved_at timestamptz not null default now(),
    past pg_snapshot not null default pg_current_snapshot(),
    turned_at timestamptz not null default now(),
    server text not null,
    free_at timestamptz not null default now()
  );
  insert into ${READER} (server) values (${SERVER});
`

/* Columns that an installation of an earlier commit has not. */
const COLUMNS = [
  [LOG, 'at', 'timestamptz not null default clock_timestamp()'],
  [READER, 'server', `text not null default ''`],
  [READER, 'free_at', 'timestamptz not null default now()'],
] as const

/** The shape of `INSTALL`, whatever stands there. An unknown server is another one: everybody is asked to read again, once. */
async function completeColumns(client: postgres.Sql): Promise<string[]> {
  const found = await client<Array<{ address: string; name: string }>>`
    select address, name from unnest(
      ${COLUMNS.map(([address]) => address)}::text[], ${COLUMNS.map(([, name]) => name)}::text[]
    ) as wanted (address, name)
    where not exists (
      select from pg_attribute where attrelid = to_regclass(address) and attname = name and not attisdropped
    )`
  const missing = COLUMNS.filter(([address, name]) => found.some((one) => one.address === address && one.name === name))
  if (missing.length === 0) return []
  await patiently(client, [
    ...missing.map(([address, name, type]) => `alter table ${address} add column ${name} ${type}`),
    `alter table ${READER} alter column server drop default`,
  ])
  return missing.map(([, name]) => name)
}

/* A trigger waits for everybody who is writing to the table, and everybody after waits for it: a short try, many times. A second would
   not do, autovacuum gives way only after that. */
const PATIENCE = `set local lock_timeout = '2s'`
const TRIES = 20
const PAUSE_MS = 500

async function patiently(client: postgres.Sql, statements: readonly string[], tries = TRIES): Promise<void> {
  try {
    await client.begin((sql) => sql.unsafe([PATIENCE, ...statements].join(';\n')))
  } catch (error) {
    if (tries <= 1 || !isLockTimeout(error)) throw error
    await sleep(PAUSE_MS)
    await patiently(client, statements, tries - 1)
  }
}

/** What the function of a child row reads: the table of every owner it may have, and his columns. */
const ownersIn = (watched: Watched): { address: string; columns: string[] }[] =>
  everyOwnerOf(watched).flatMap((entry) =>
    entry.of ? [{ address: addressOf(entry.of.table), columns: ownerColumnsOf(entry) }] : [],
  )

/* Asked of the database: a body with the name of a lost column would be created without a word and would fail at the first write. */
async function refuseUnknown(client: postgres.Sql, watched: readonly (readonly [string, Watched])[]): Promise<void> {
  const wanted = watched.flatMap(([name, entry]) => [
    {
      name,
      address: addressOf(entry.table),
      columns: Object.values(getColumns(entry.table)).map((column) => column.name),
    },
    ...ownersIn(entry).map((owner) => ({ name, ...owner })),
  ])
  const found = await client<Array<{ address: string; names: string[] | null }>>`
    select address, (
      select array_agg(attname::text) from pg_attribute
      where attrelid = to_regclass(address) and attnum > 0 and not attisdropped
    ) as names
    from unnest(${wanted.map(({ address }) => address)}::text[]) as address`
  const columnsOf = new Map(found.map(({ address, names }) => [address, names]))
  const lost = wanted.flatMap(({ name, address, columns }) => {
    const known = columnsOf.get(address)
    if (!known) return [`${name}: the database has no table ${address}`]
    return columns
      .filter((column) => !known.includes(column))
      .map((column) => `${name}: the table ${address} has no column "${column}"`)
  })
  if (lost.length > 0) throw new Error(`the watched tables are not what the schema says:\n${lost.join('\n')}`)
}

/** The tables of the owners with their schemas: what the search path of the migrator finds, the function would not. */
async function ownerAddresses(
  client: postgres.Sql,
  watched: readonly (readonly [string, Watched])[],
): Promise<(watched: Watched) => string | undefined> {
  const short = watched.flatMap(([, entry]) => ownersIn(entry).map(({ address }) => address))
  const found = await client<Array<{ address: string; full: string }>>`
    select address, quote_ident(nspname) || '.' || address as full
    from unnest(${short}::text[]) as address
      join pg_class on pg_class.oid = to_regclass(address) join pg_namespace on pg_namespace.oid = relnamespace`
  const fullOf = new Map(found.map(({ address, full }) => [address, full]))
  return ({ of }) => {
    if (!of) return undefined
    const address = addressOf(of.table)
    return getTableConfig(of.table).schema === undefined ? fullOf.get(address) : address
  }
}

/** Grants that the functions lack: they read the owner of a child row. Without them every change would be told to everybody. */
async function unreadOwners(client: postgres.Sql, watched: readonly (readonly [string, Watched])[]): Promise<string[]> {
  const owners = watched.flatMap(([, entry]) => ownersIn(entry))
  const refused = await client<Array<{ address: string; me: string }>>`
    select distinct address, current_user::text as me
    from unnest(${owners.flatMap(({ address, columns }) => columns.map(() => address))}::text[],
      ${owners.flatMap(({ columns }) => columns)}::text[]) as wanted (address, name)
    where not has_column_privilege(to_regclass(address), name, 'select')`
  return refused.map(({ address, me }) => {
    const all = new Set(owners.filter((one) => one.address === address).flatMap((one) => one.columns))
    return `  grant select (${[...all].map(quoted).join(', ')}) on ${address} to ${quoted(me)}`
  })
}

/* With the triggers and without the gate everything is green, and no page is live. */
function refuseWithoutGate(): void {
  if (!isDeployed(process.env) || gateFromEnv() !== undefined) return
  throw new Error(
    'не задан REALTIME_GATE_URL: без шлюза ни одна страница не узнает об изменениях. Мигратору, как и серверу, нужны REALTIME_GATE_URL и REALTIME_GATE_KEY',
  )
}

/* Whoever uses a part of the package has its schema: its tables are watched without being named. */
async function partsOf(client: postgres.Sql): Promise<[string, Watched][]> {
  const own = [...watchedOf(voiceTables), ...watchedOf(telegramTables)]
  const found = await client<Array<{ address: string }>>`
    select address from unnest(${own.map(([, { table }]) => addressOf(table))}::text[]) as address
    where to_regclass(address) is not null`
  const known = new Set(found.map(({ address }) => address))
  return own.filter(([, { table }]) => known.has(addressOf(table)))
}

/**
 * Migrator step: brings the triggers of the watched tables to `tables`, the same list as in `defineRealtime`; without a difference it
 * changes nothing and says nothing. The tables of `/voice` and `/telegram/link` join it by themselves. `appRole` is the role of the pods when
 * it is not the migrator's. Whoever else writes into a watched table needs no rights here: the triggers act for the migrator. A table of
 * another owner is watched with his `grant trigger`, that of a parent (`watchOf`) is read with his `grant select`, and nothing here takes
 * more. In a deployment it stops before the migrations when the address of the gate or its key is missing.
 */
export function realtimeSchema({ tables = {}, appRole }: { tables?: Tables; appRole?: string } = {}): MigrationStep {
  return {
    name: 'realtime',
    /* The parts it watches are installed by steps of their own. */
    isLast: true,
    async before() {
      refuseWithoutGate()
    },
    async run(client, log) {
      const watched = [...watchedOf(tables), ...(await partsOf(client))]
      await refuseUnknown(client, watched)
      const [found] = await client<Array<{ installed: boolean }>>`select to_regclass(${LOG}) is not null as installed`
      if (found?.installed !== true) {
        await client.begin((sql) => sql.unsafe(INSTALL))
        log('schema installed')
      } else {
        const added = await completeColumns(client)
        if (added.length > 0) log(`columns: ${added.join(', ')}`)
      }

      const functions = await client<Array<{ name: string; body: string }>>`
        select proname as name, prosrc as body from pg_proc where pronamespace = ${SCHEMA_NAME}::regnamespace`
      const bodies = new Map(functions.map(({ name, body }) => [name, body]))
      const triggers = await client<
        Array<{ trigger: string; address: string; name: string; tab: string; on: boolean }>
      >`
        select tgname as trigger, tgrelid::regclass::text as address, proname as name, tgrelid::text as tab,
          tgenabled = 'O' as on
        from pg_trigger join pg_proc on pg_proc.oid = tgfoid
        where pronamespace = ${SCHEMA_NAME}::regnamespace`
      const ids = await client<Array<{ name: string; tab: string; may: boolean; me: string }>>`
        select name, to_regclass(address)::oid::text as tab, has_table_privilege(to_regclass(address), 'trigger') as may,
          current_user::text as me
        from unnest(${watched.map(([name]) => name)}::text[], ${watched.map(([, entry]) => addressOf(entry.table))}::text[])
          as wanted (name, address)`
      const tabOf = new Map(ids.map(({ name, tab }) => [name, tab]))

      const kept = new Set(tabOf.values())
      const left = triggers.filter(({ tab }) => !kept.has(tab))
      /* Not of this list at all: another application of the same database, and not ours to remove. */
      const strange = new Map(
        left.filter(({ name }) => !Object.hasOwn(tables, name)).map((has) => [has.name, has.address]),
      )
      /* A name may have gone to another table: its function is made anew then. */
      const over = Map.groupBy(
        left.filter(({ name }) => !strange.has(name)),
        ({ name }) => name,
      )
      const unwatched = watched.flatMap(([name, entry]) => {
        const missing = TRIGGERS.filter(
          (wanted) =>
            over.has(name) ||
            !triggers.some(
              (has) => has.on && has.trigger === wanted.name && has.name === name && has.tab === tabOf.get(name),
            ),
        )
        return missing.length === 0 ? [] : [{ name, address: addressOf(entry.table), missing }]
      })
      const refused = [
        ...unwatched.flatMap(({ name, address }) => {
          const { may, me = '' } = ids.find((one) => one.name === name) ?? {}
          return may === true ? [] : [`  grant trigger on ${address} to ${quoted(me)}`]
        }),
        ...(await unreadOwners(client, watched)),
      ]
      if (refused.length > 0)
        throw new Error(`no right to watch these tables; it is for their owner to say:\n${refused.join('\n')}`)

      for (const [name, own] of over) {
        /* With its triggers: to drop one of them by itself takes the owner of the table, who may be another. */
        // oxlint-disable-next-line no-await-in-loop -- one after another on purpose
        await patiently(client, [`drop function ${functionOf(name)}() cascade`])
        bodies.delete(name)
        for (const address of new Set(own.map((has) => has.address))) log(`${address} is not watched any more`)
      }

      const ownerOf = await ownerAddresses(client, watched)
      const stale = watched
        .map(([name, entry]) => ({ name, body: bodyOf(name, entry, ownerOf) }))
        .filter(({ name, body }) => bodies.get(name) !== body)
      if (stale.length > 0) {
        await client.begin((sql) => sql.unsafe(stale.map(({ name, body }) => createFunction(name, body)).join('\n')))
        log(`functions: ${stale.map(({ name }) => name).join(', ')}`)
      }

      /* One table after another, each in a transaction of its own: no two tables are held at once. */
      for (const { name, address, missing } of unwatched) {
        // oxlint-disable-next-line no-await-in-loop -- one after another on purpose
        await patiently(
          client,
          missing.map((trigger) => trigger.create(name, address)),
        )
        log(`${name} is watched`)
      }

      for (const [name, address] of strange) {
        log(`${address} is watched as ${name}, a name this list does not have. If it is a table this application has given up:
  drop function ${functionOf(name)} cascade
Another application needs a database of its own: the pods of both would take the changes from each other`)
      }
      const unused = [...bodies.keys()].filter((name) => !tabOf.has(name) && !strange.has(name))
      if (unused.length > 0)
        await client.unsafe(unused.map((name) => `drop function ${functionOf(name)}();`).join('\n'))

      if (appRole === undefined) return
      await client`grant usage on schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
      await client`grant select, insert, update, delete on all tables in schema ${client(SCHEMA_NAME)} to ${client(appRole)}`
    },
  }
}
