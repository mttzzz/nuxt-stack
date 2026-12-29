import { type GetColumnData, getColumns } from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'

import type { Circle } from '../protocol.ts'

type Scalar = string | number | boolean | bigint

/** Columns whose value can stand in the name of a circle. A date, a list or a custom type cannot: the log would show it in another form. */
type ColumnOf<Table extends PgTable> = keyof Table['_']['columns'] & string
type Nameable<Table extends PgTable> = {
  [Key in ColumnOf<Table>]: Table['_']['columns'][Key]['_'] extends { dataType: 'custom' }
    ? never
    : Table['_']['columns'][Key]['_']['data'] extends Scalar
      ? Key
      : never
}[ColumnOf<Table>]

/** Columns a day can be taken from. */
type DayOf<Table extends PgTable> = {
  [Key in ColumnOf<Table>]: Table['_']['columns'][Key]['_'] extends {
    dataType: 'object date' | 'string date' | 'string timestamp'
  }
    ? Key
    : never
}[ColumnOf<Table>]

/* JSON has no big integer. */
type Told<Value> = Value extends bigint ? string : Value

/** What `circlesOf` gets: the named columns alone. */
export type NamedColumns<Table extends PgTable, Name extends ColumnOf<Table>> = {
  [Key in Name]: Told<GetColumnData<Table['_']['columns'][Key]>>
}

export interface WatchOptions<Column extends string = string, Day extends string = string> {
  /** Columns nobody looks at: an update of these alone says nothing. `updated_at` is one without being named. */
  noise?: readonly Column[]
  /** Where the day of a row stands, or its first and its last one: a query of a month, `{ table, days }`, then sleeps through a change in another. */
  days?: Day | readonly [from: Day, to: Day]
}

export interface Watched {
  table: PgTable
  columns: readonly string[]
  noise: readonly string[]
  /** One column, or the first day and the last one. */
  days?: readonly string[]
  circlesOf: (row: Readonly<Record<string, unknown>>) => readonly Circle[]
  /** Of the package's own tables: what the messages say instead of the name, so that several tables are one word. */
  word?: string
  /** Of the package's own tables: the named columns are those of `table`, whose key stands in the column `key` of this one. */
  of?: { table: PgTable; key: string }
}

/** The key is the name of the table in `meta.live` of a query. A sentence instead of `watch` says why nobody hears of the table. */
export type Tables = Readonly<Record<string, Watched | string>>

/**
 * Changes of the table are told to the circles of `circlesOf`, of the row as it was and as it has become. Name only the columns the circles
 * are made of, and the primary key: with it a page of one record does not read again for the sake of another. Without the key a bulk
 * change stays one line for every group.
 */
export function watch<Table extends PgTable, const Names extends readonly [Nameable<Table>, ...Nameable<Table>[]]>(
  table: Table,
  columns: Names,
  circlesOf: (row: NamedColumns<Table, Names[number]>) => readonly Circle[],
  { noise = [], days }: WatchOptions<ColumnOf<Table>, DayOf<Table>> = {},
): Watched {
  const dated = [days ?? []].flat()
  for (const column of noise) {
    if (dated.some((day) => day === column))
      throw new Error(`watch: ${column} is noise, and nobody would hear of a row that goes to another day`)
  }
  return {
    table,
    columns,
    noise,
    ...(dated.length > 0 && { days: dated }),
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the reader gives the columns named here, see `readRow` */
    circlesOf: circlesOf as Watched['circlesOf'],
  }
}

/** A table whose rows belong to those of another one, a reply to its message: it tells whom that row tells, under the same word. */
export const watchOf = <Table extends PgTable>(
  table: Table,
  key: ColumnOf<Table>,
  { table: owner, columns, circlesOf }: Watched,
  { word, noise = [] }: Pick<WatchOptions<ColumnOf<Table>>, 'noise'> & { word: string },
): Watched => ({ table, columns, noise, circlesOf, word, of: { table: owner, key } })

export const isWatched = (entry: Watched | string): entry is Watched => typeof entry !== 'string'

/** The watched ones of the list with their names. */
export const watchedOf = (tables: Tables): [name: string, entry: Watched][] =>
  Object.entries(tables).filter((pair): pair is [string, Watched] => isWatched(pair[1]))

/** The column of a primary key of one column, by its name in the code: the `ids` of a message are its values. */
export function idOf({ table, columns, of }: Watched): string | undefined {
  if (of) return undefined
  const keys = primaryKeyOf(table)
  const found = Object.entries(getColumns(table)).find(([, column]) => column.name === keys[0])?.[0]
  return keys.length === 1 && found !== undefined && columns.includes(found) ? found : undefined
}

/** Names of the columns of the primary key in the database. */
export function primaryKeyOf(table: PgTable): string[] {
  const { columns, primaryKeys } = getTableConfig(table)
  const own = columns.filter(({ primary }) => primary)
  return (own.length > 0 ? own : (primaryKeys[0]?.columns ?? [])).map(({ name }) => name)
}

/* The key names a function in the database and stands in every message. */
const NAME = /^[a-z][\w-]{0,62}$/iu

/**
 * The tables of the project, every one of them: `watch(…)`, or a sentence why nobody hears of it. In a file of its own
 * (`server/realtime-tables.ts`): the migrator imports it too and must not pull in the code of the pods.
 */
export function defineTables<const List extends Tables>(tables: List): List {
  const names = new Map<PgTable, string>()
  for (const [name, entry] of Object.entries(tables)) {
    if (!NAME.test(name)) throw new Error(`defineTables: "${name}" is not a name of a table`)
    if (!isWatched(entry)) {
      if (entry.trim() === '') throw new Error(`defineTables: ${name}: say why nobody hears of it`)
      continue
    }
    const twice = names.get(entry.table)
    if (twice !== undefined) throw new Error(`defineTables: ${name} and ${twice} are one table`)
    names.set(entry.table, name)
  }
  return tables
}
