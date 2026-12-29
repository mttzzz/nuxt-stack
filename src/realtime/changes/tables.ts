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

/** Of a row that finds whom it concerns by its owner. */
export interface OwnedOptions<Column extends string = string, Day extends string = string> extends WatchOptions<
  Column,
  Day
> {
  /** Who hears of a row whose key is empty or whose owner is gone: everybody, unless no page shows such a row to anybody but its author. */
  unowned?: 'nobody'
}

export interface Watched extends Pick<OwnedOptions, 'unowned'> {
  table: PgTable
  columns: readonly string[]
  noise: readonly string[]
  /** One column, or the first day and the last one. */
  days?: readonly string[]
  circlesOf: (row: Readonly<Record<string, unknown>>) => readonly Circle[]
  /** Of the package's own tables: what the messages say instead of the name, so that several tables are one word. */
  word?: string
  /** The named columns are those of `table`, whose key stands in the column `key` of this one. */
  of?: { table: PgTable; key: string }
  /** The same row by its other owners: whose key is the first that is set tells. */
  or?: readonly Watched[]
}

/** A table that names columns of its own. */
interface WatchedItself extends Watched {
  of?: undefined
}

/** The key is the name of the table in `meta.live` of a query. A sentence instead of `watch` says why nobody hears of the table. */
export type Tables = Readonly<Record<string, Watched | string>>

/** A row that changes this alone would go to another day, or to another owner, and nobody would hear. */
function refuseNoise(noise: readonly string[], where: readonly string[], who: string): void {
  const lost = where.find((column) => noise.includes(column))
  if (lost !== undefined)
    throw new Error(`${who}: ${lost} is noise, and nobody would hear of a row that goes to another day or owner`)
}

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
): WatchedItself {
  const dated = [days ?? []].flat()
  refuseNoise(noise, dated, 'watch')
  return {
    table,
    columns,
    noise,
    ...(dated.length > 0 && { days: dated }),
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the reader gives the columns named here, see `readRow` */
    circlesOf: circlesOf as Watched['circlesOf'],
  }
}

/** Does the column hold the key of the owner? What the schema does not say is believed. */
function isKeyOf(table: PgTable, column: string, owner: PgTable, ownerKey: string): boolean {
  const { foreignKeys } = getTableConfig(table)
  const targets = foreignKeys
    .map((key) => key.reference())
    .filter(({ columns }) => columns.length === 1 && columns[0]!.name === column)
  return (
    targets.length === 0 ||
    targets.some(({ foreignTable, foreignColumns }) => foreignTable === owner && foreignColumns[0]!.name === ownerKey)
  )
}

function childOf(
  table: PgTable,
  key: string,
  { table: owner, columns, circlesOf }: WatchedItself,
  { noise = [], days, unowned }: OwnedOptions,
): Watched {
  const { name } = getTableConfig(owner)
  const [ownerKey, ...others] = primaryKeyOf(owner)
  if (ownerKey === undefined || others.length > 0) throw new Error(`watchOf: ${name} has no primary key of one column`)
  if (!isKeyOf(table, getColumns(table)[key]!.name, owner, ownerKey))
    throw new Error(`watchOf: ${getTableConfig(table).name}.${key} does not refer to the primary key of ${name}`)
  const dated = [days ?? []].flat()
  refuseNoise(noise, [key, ...dated], 'watchOf')
  return {
    table,
    columns,
    noise,
    ...(dated.length > 0 && { days: dated }),
    ...(unowned && { unowned }),
    circlesOf,
    of: { table: owner, key },
  }
}

/**
 * A child row whose table does not hold whom it concerns: it tells whom the row of `owner` tells, the one whose primary key stands in the column
 * `key`; handed to another, it tells both. The messages name the child's own id. When the key is empty, or the owner is gone, everybody hears,
 * without the id.
 * `owner` is what the owner's table has in the list itself, or a `watch` of its own; the options are the child's.
 *
 *     clients: watchOf(clients, 'designerId', designer),
 *
 * A change of the owner says nothing of his children: a query names both tables.
 */
export function watchOf<Table extends PgTable>(
  table: Table,
  key: Nameable<Table>,
  owner: WatchedItself,
  options?: OwnedOptions<ColumnOf<Table>, DayOf<Table>>,
): Watched
/**
 * The same for a row that belongs to one of several: the first key that is set decides, in the order they are written here.
 *
 *     files: watchOf(files, { claimId: claim, draftId: draft }),
 */
export function watchOf<Table extends PgTable, Key extends Nameable<Table>>(
  table: Table,
  owners: Readonly<Record<Key, WatchedItself>>,
  options?: OwnedOptions<Exclude<ColumnOf<Table>, Key>, DayOf<Table>>,
): Watched
export function watchOf(
  table: PgTable,
  by: string | Readonly<Record<string, WatchedItself>>,
  second: WatchedItself | OwnedOptions = {},
  third: OwnedOptions = {},
): Watched {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an owner stands beside the name of a key alone, see the overloads */
  if ('table' in second) return childOf(table, by as string, second, third)
  const [first, ...or] = Object.entries(by).map(([key, owner]) => childOf(table, key, owner, second))
  if (!first) throw new Error(`watchOf: ${getTableConfig(table).name}: no owner is named`)
  return or.length === 0 ? first : { ...first, or }
}

/** A part of the rows of another table, under the same word, a reply to its message. An owner who is gone has told of it himself. */
export const watchPart = <Table extends PgTable>(
  table: Table,
  key: ColumnOf<Table>,
  { table: owner, columns, circlesOf }: WatchedItself,
  { word, noise = [] }: Pick<WatchOptions<ColumnOf<Table>>, 'noise'> & { word: string },
): Watched => ({ table, columns, noise, circlesOf, word, of: { table: owner, key } })

/* How the log has a row of `watchOf`. Apart from each other, and called as no column is: the `id` of the owner must not pass for that of the row,
   neither here nor in a pod of the version before. */
/** The id of the row itself. */
export const ID = '@id'
/** The named columns of its owner; null: he is not known. */
export const OWNER = '@of'
/** Of a row with several possible owners: the same under the name of the key that has decided. Not `@of`: a pod that knows of one owner, who has
 *  a column of that name, would take it for his. */
export const DECIDED = '@by'

/** Of `watchOf`: is told by the owner's columns, under a name of its own. */
export const isChild = ({ of, word }: Watched): boolean => of !== undefined && word === undefined

/** The entry by each of its possible owners, the first to decide first. */
export const everyOwnerOf = (watched: Watched): readonly Watched[] => [watched, ...(watched.or ?? [])]

export const isWatched = (entry: Watched | string): entry is Watched => typeof entry !== 'string'

/** The watched ones of the list with their names. */
export const watchedOf = (tables: Tables): [name: string, entry: Watched][] =>
  Object.entries(tables).filter((pair): pair is [string, Watched] => isWatched(pair[1]))

/** Under what name the log has the value of a primary key of one column, by its name in the code: the `ids` of a message are these values. */
export function idOf(watched: Watched): string | undefined {
  const { table, columns, of } = watched
  const keys = primaryKeyOf(table)
  if (of) return isChild(watched) && keys.length === 1 ? ID : undefined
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
