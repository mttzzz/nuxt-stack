import { getColumns } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'

import { DAYS } from '../days.ts'
import { spareIdOf } from './bulk.ts'
import { ASLEEP, IDS_MAX, LOG, READER, SCHEMA_NAME, VALUES_MAX } from './schema.ts'
import { DECIDED, everyOwnerOf, ID, idOf, isChild, OWNER, primaryKeyOf, type Watched } from './tables.ts'

/* THE FUNCTION OF A WATCHED TABLE, one for its four triggers. */

export const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const text = (value: string): string => `'${value.replaceAll("'", "''")}'`

export function addressOf(table: PgTable): string {
  const { schema, name } = getTableConfig(table)
  return schema === undefined ? quoted(name) : `${quoted(schema)}.${quoted(name)}`
}

/** Columns nobody reads: an update of these alone is not a change. */
const NOISE = new Set(['updated_at', 'updatedAt'])

/* A value of these may be long, and the comparison stops at the first difference: the short ones first. */
const LONG = /^(?:text|jsonb?|bytea|xml)\b|\[\]$/iu

/* Written into the body as a comment too: the text of the body, which the migrator compares, then tells everything about the function.
   Compiling the plan of a statement of ten thousand rows takes ten times as long as running it. */
const OPTIONS = `security definer set search_path = '' set lock_timeout = '1s' set jit = off`

/* As JSON has it, or as text: `numeric` and `bigint` would lose digits. */
const isPlain = (dataType: string): boolean => /^(?:number|boolean)\b/u.test(dataType)

/* So long the text of the days of one value may be: some fourteen spans, more are one from the first to the last. */
const DAYS_LENGTH = 200

/** The days of all the rows that give one value, as `int4multirange` has them; null when one of them has none, or an endless one. The time zone is that of
 *  nobody: a moment is of the day it is in UTC, of the one before or of the one after. */
function daysIn({ table, days = [] }: Watched): { columns: { alias: string; sql: string }[]; sql: string } {
  const columns = getColumns(table)
  const found = days.map((key, index) => {
    const type = columns[key]!.getSQLType()
    const alias = `d${String(index)}`
    const moment = type.includes('with time zone') ? `(${alias} at time zone 'UTC')` : alias
    return {
      alias,
      sql: quoted(columns[key]!.name),
      isDate: type === 'date',
      day: `${moment}::date - '1970-01-01'::date`,
    }
  })
  const list = found.map(({ day }) => day).join(', ')
  const wide = found.every(({ isDate }) => isDate) ? '0' : '1'
  const isKnown = found.map(({ alias }) => `isfinite(${alias})`).join(' and ')
  const spans = `range_agg(case when ${isKnown} then int4range(least(${list}) - ${wide}, greatest(${list}) + ${wide}, '[]') end)`
  return {
    columns: found,
    sql: `case when bool_and(coalesce(${isKnown}, false)) then
      case when length(${spans}::text) <= ${String(DAYS_LENGTH)} then ${spans} else multirange(range_merge(${spans})) end::text end`,
  }
}

const keysOf = ({ table }: Watched): string[] => primaryKeyOf(table).map(quoted)

/** What the function reads of the owner's table: his key and the named columns, as the database calls them. */
export const ownerColumnsOf = ({ columns, of }: Watched): string[] => {
  if (!of) return []
  const owned = getColumns(of.table)
  return [...new Set([...primaryKeyOf(of.table), ...columns.map((key) => owned[key]!.name)])]
}

/** The body of the function: its text in the database is compared with this one. `ownerAddress`: with its schema, the function has no search path. */
export function bodyOf(
  name: string,
  watched: Watched,
  ownerAddress = ({ of }: Watched): string | undefined => of && addressOf(of.table),
): string {
  const { of, word = name } = watched
  const columns = getColumns(watched.table)
  /* The first one has no number: that is how the functions stand in the databases, and a new text would have them all written again. */
  const owners = everyOwnerOf(watched).map((entry, place) => {
    const nth = place === 0 ? '' : `_${String(place)}`
    const owned = getColumns(entry.of?.table ?? entry.table)
    return {
      entry,
      row: `o${nth}`,
      key: `p${String(place)}`,
      has: `has${nth}`,
      named: entry.columns.map((key, index) => {
        const column = owned[key]!
        const sql = `${quoted(column.name)}${isPlain(column.dataType) ? '' : '::text'}`
        return { key, alias: `v${String(index)}${nth}`, sql, row: `o${nth}` }
      }),
    }
  })
  const named = owners.flatMap((owner) => owner.named)
  const compared = Object.entries(columns)
    .filter(([key, column]) => !NOISE.has(column.name) && !watched.noise.includes(key))
    .map(([, column]) => ({ name: quoted(column.name), isLong: LONG.test(column.getSQLType()) }))
    .toSorted((a, b) => Number(a.isLong) - Number(b.isLong))
    .map((column) => column.name)
  const keys = keysOf(watched)
  const whole = (side: string): string => `row(${compared.map((column) => `${side}.${column}`).join(', ')})`
  const spare = spareIdOf(watched)
  const most = spare === undefined ? VALUES_MAX : IDS_MAX
  /* Rows with a key differ all, and a changed one gives two values: there is no need to look at more of them than may be named. */
  const id = idOf(watched)
  const enough = id === undefined ? '' : ` limit ${String(2 * most + 2)}`
  /* Beside the columns of the owner: the id of the row itself, and whether he is there at all. No alias is a name a column may have. */
  const isOwned = isChild(watched)
  const ownId = isOwned && id !== undefined ? [{ alias: 'k0', sql: `${keysOf(watched)[0]!}::text` }] : []
  const grouping = [...named, ...ownId, ...(isOwned ? owners.map(({ has }) => ({ alias: has })) : [])]
  const aliases = grouping.map(({ alias }) => alias).join(', ')
  /* What is taken of the changed rows themselves: the named columns, or the key of the row they belong to. */
  const days = watched.days && daysIn(watched)
  const own = [...ownId, ...(days?.columns ?? [])]
  const taken = of
    ? [
        ...owners.map(({ entry, key }) => ({
          alias: isOwned ? key : 'owner',
          sql: quoted(columns[entry.of!.key]!.name),
        })),
        ...own,
      ]
    : [...named, ...own]
  const takenAliases = taken.map(({ alias }) => alias).join(', ')
  const values = (side: string): string => taken.map(({ alias, sql }) => `${side}.${sql} as ${alias}`).join(', ')
  const found = (rows: string, limit = enough): string => {
    if (!of) return `(${rows}${limit})`
    const fromOwner = named.map(({ alias, sql, row }) => `${row}.${sql} as ${alias}`)
    const ownerKeyOf = ({ entry, row }: (typeof owners)[number]): string =>
      `${row}.${quoted(primaryKeyOf(entry.of!.table)[0]!)}`
    if (!isOwned)
      return `(select ${fromOwner.join(', ')} from (${rows}) as own
          join ${ownerAddress(watched)!} o on ${ownerKeyOf(owners[0]!)} = own.owner)`
    const areThere = owners.map((owner) => `${ownerKeyOf(owner)} is not null as ${owner.has}`)
    /* The first key that is set decides, also when its owner is gone: the next one is looked for only when it is empty. */
    const joins = owners.map((owner, place) => {
      const before = owners.slice(0, place).map(({ key }) => `own.${key} is null and `)
      return `left join ${ownerAddress(owner.entry)!} ${owner.row} on ${before.join('')}${ownerKeyOf(owner)} = own.${owner.key}`
    })
    return `(select ${[...fromOwner, ...own.map(({ alias }) => `own.${alias}`), ...areThere].join(', ')}
          from (${rows}${limit}) as own ${joins.join(' ')})`
  }

  const pairsOf = (columnsOf: readonly { key: string; alias: string }[]): string =>
    `jsonb_build_object(${columnsOf.map(({ key, alias }) => `${text(key)}, ${alias}`).join(', ')})`
  const objectOf = (columnsOf: readonly { key: string; alias: string }[]): string => `jsonb_agg(${pairsOf(columnsOf)})`
  const decided = owners.map((owner) => {
    const pairs = pairsOf(owner.named)
    return `when ${owner.has} then ${watched.or ? `jsonb_build_object(${text(owner.entry.of!.key)}, ${pairs})` : pairs}`
  })
  const logged = isOwned
    ? [
        ...ownId.map(({ alias }) => ({ key: ID, alias })),
        { key: watched.or ? DECIDED : OWNER, alias: `case ${decided.join(' ')} end` },
      ]
    : named
  const kept = (
    isOwned ? grouping.filter(({ alias }) => alias !== 'k0') : named.filter(({ key }) => key !== spare)
  ).map(({ alias }) => alias)
  const loggedKept = logged.filter(({ key }) => key !== spare)
  /* All the changed rows are gone through for it, and the first question has stopped at the first few hundred. */
  const withoutIds = (rows: string): string =>
    kept.length === 0
      ? `told := '[{}]';`
      : `select case when count(*) <= ${String(VALUES_MAX)} then ${objectOf(loggedKept)} else '[]' end into told
        from (select distinct ${kept.join(', ')} from ${found(rows, '')} as found limit ${String(VALUES_MAX + 1)}) as few;`
  /* Not among what is distinct: a row that goes to another day stays one value, and a table does not reach its bound sooner for its days. A bulk
     without the ids gives them up too. */
  const told = days ? [...logged, { key: DAYS, alias: 'days' }] : logged
  const few = days ? `select ${aliases}, ${days.sql} as days` : `select distinct ${aliases}`
  const grouped = days ? ` group by ${aliases}` : ''
  const say = (
    rows: string,
  ): string => `select count(*), case when count(*) <= ${String(most)} then ${objectOf(told)} else '[]' end into amount, told
      from (${few} from ${found(rows)} as found${grouped} limit ${String(most + 1)}) as few;${
        spare === undefined
          ? ''
          : `
      if amount > ${String(most)} then
        ${withoutIds(rows)}
      end if;`
      }`

  /* A full join cannot be made by a nested loop: the plan kept since a statement of one row stays good for one of ten thousand. */
  const pairs = `from old_rows o full join new_rows n on ${keys.map((key) => `o.${key} = n.${key}`).join(' and ')}`
  const sides = (['o', 'n'] as const)
    .map((side) => `(${side}.${keys[0] ?? ''} is not null, ${taken.map(({ sql }) => `${side}.${sql}`).join(', ')})`)
    .join(', ')
  const updated =
    keys.length === 0
      ? `select ${values('o')} from old_rows o union all select ${values('n')} from new_rows n`
      : `select ${takenAliases} ${pairs}
        cross join lateral (values ${sides}) as side (here, ${takenAliases})
        where here and record_image_ne(${whole('o')}, ${whole('n')})`

  /* A write never fails because of the log: whatever can go wrong with it is found out in a block of its own, and then the line is written
     outside of any. A line written inside would give every statement a number of a transaction of its own, and past 64 of them in one
     transaction every reader of the server looks them up one by one. */
  return `
/* ${OPTIONS} */
declare
  amount bigint := 1;
  told jsonb;
begin
  begin
    lock table ${LOG} in row exclusive mode;
    perform tab, rows from ${LOG} limit 0;
    /* The part has been taken out of the application, or nobody runs it: the log would grow for ever. Whoever comes back is told to read
       everything again. */
    if exists (select from ${READER} where turned_at < now() - interval '${ASLEEP}') then
      return null;
    end if;
  exception when others then
    raise warning '${SCHEMA_NAME}: the change is not told: %', sqlerrm;
    return null;
  end;
  begin
    if tg_op = 'INSERT' then
      ${say(`select ${values('n')} from new_rows n`)}
    elsif tg_op = 'UPDATE' then
      ${say(updated)}
    elsif tg_op = 'DELETE' then
      ${say(`select ${values('o')} from old_rows o`)}
    end if;
  exception when others then
    /* A column that is gone: say that anything may have changed. */
    raise warning '${SCHEMA_NAME}: %', sqlerrm;
    amount := 1;
    told := null;
  end;
  if amount > 0 then
    insert into ${LOG} (tab, rows) values (${text(word)}, told);
  end if;
  return null;
end
`
}

export const functionOf = (name: string): string => `${SCHEMA_NAME}.${quoted(name)}`

export const createFunction = (name: string, body: string): string => `
  create or replace function ${functionOf(name)}() returns trigger language plpgsql ${OPTIONS} as $body$${body}$body$;
  revoke execute on function ${functionOf(name)}() from public;`

const EVENTS = {
  insert: 'referencing new table as new_rows',
  update: 'referencing old table as old_rows new table as new_rows',
  delete: 'referencing old table as old_rows',
  truncate: '',
} as const

export const TRIGGERS = Object.entries(EVENTS).map(([event, rows]) => ({
  name: `${SCHEMA_NAME}_${event}`,
  create: (name: string, address: string): string =>
    `create or replace trigger ${SCHEMA_NAME}_${event} after ${event} on ${address} ${rows}
       for each statement execute function ${functionOf(name)}()`,
}))
