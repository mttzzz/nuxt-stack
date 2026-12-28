import { getColumns } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'

import { LOG, SCHEMA_NAME, VALUES_MAX } from './schema.ts'
import { idOf, primaryKeyOf, type Watched } from './tables.ts'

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

/** The body of the function: its text in the database is compared with this one. */
export function bodyOf(name: string, watched: Watched): string {
  const { of, word = name } = watched
  const columns = getColumns(watched.table)
  const owned = getColumns(of?.table ?? watched.table)
  const named = watched.columns.map((key, index) => {
    const column = owned[key]!
    return { key, alias: `v${String(index)}`, sql: `${quoted(column.name)}${isPlain(column.dataType) ? '' : '::text'}` }
  })
  const compared = Object.entries(columns)
    .filter(([key, column]) => !NOISE.has(column.name) && !watched.noise.includes(key))
    .map(([, column]) => ({ name: quoted(column.name), isLong: LONG.test(column.getSQLType()) }))
    .toSorted((a, b) => Number(a.isLong) - Number(b.isLong))
    .map((column) => column.name)
  const keys = primaryKeyOf(watched.table).map(quoted)
  const whole = (side: string): string => `row(${compared.map((column) => `${side}.${column}`).join(', ')})`
  /* Rows with a key differ all, and a changed one gives two values: there is no need to look at more of them than may be named. */
  const enough = idOf(watched) === undefined ? '' : ` limit ${String(2 * VALUES_MAX + 2)}`
  const aliases = named.map(({ alias }) => alias).join(', ')
  /* What is taken of the changed rows themselves: the named columns, or the key of the row they belong to. */
  const taken = of ? [{ alias: 'owner', sql: quoted(columns[of.key]!.name) }] : named
  const takenAliases = taken.map(({ alias }) => alias).join(', ')
  const values = (side: string): string => taken.map(({ alias, sql }) => `${side}.${sql} as ${alias}`).join(', ')
  const found = (rows: string): string =>
    of
      ? `(select ${named.map(({ alias, sql }) => `o.${sql} as ${alias}`).join(', ')} from (${rows}) as own
          join ${addressOf(of.table)} o on o.${quoted(primaryKeyOf(of.table)[0]!)} = own.owner)`
      : `(${rows}${enough})`

  const say = (rows: string): string => `insert into ${LOG} (tab, rows)
      select ${text(word)}, case when count(*) <= ${String(VALUES_MAX)} then
        jsonb_agg(jsonb_build_object(${named.map(({ key, alias }) => `${text(key)}, ${alias}`).join(', ')})) end
      from (select distinct ${aliases} from ${found(rows)} as found limit ${String(VALUES_MAX + 1)}) as told
      having count(*) > 0;`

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

  return `
/* ${OPTIONS} */
begin
  begin
    if tg_op = 'INSERT' then
      ${say(`select ${values('n')} from new_rows n`)}
    elsif tg_op = 'UPDATE' then
      ${say(updated)}
    elsif tg_op = 'DELETE' then
      ${say(`select ${values('o')} from old_rows o`)}
    else
      insert into ${LOG} (tab) values (${text(word)});
    end if;
  exception when others then
    /* A write never fails because of the log. A column that is gone: say that anything may have changed. */
    raise warning '${SCHEMA_NAME}: %', sqlerrm;
    begin
      insert into ${LOG} (tab) values (${text(word)});
    exception when others then
      raise warning '${SCHEMA_NAME}: the change is not told: %', sqlerrm;
    end;
  end;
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
