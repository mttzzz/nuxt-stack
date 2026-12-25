import { type Column, getColumns, getColumnTable, type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'

import { isCalendarStamp } from './dates.ts'

/* COLUMN AND VALUE FROM THE REQUEST. The cursor and id come from the client, and Postgres answers an invalid value with an error, that is,
   a 500: the value is checked against the column type before the query. */

export type Scalar = string | number | boolean

export type ColumnKind =
  | 'int2'
  | 'int4'
  | 'int8'
  | 'numeric'
  | 'float4'
  | 'float8'
  | 'boolean'
  | 'uuid'
  | 'timestamp'
  | 'date'
  | 'text'
  | 'enum'

/* By SQL type, not by column class: this way a custom `customType` with `numeric(20,4)` or `citext` works without configuration. */
const KINDS: readonly (readonly [RegExp, ColumnKind])[] = [
  [/^(?:smallint|smallserial|int2|serial2)$/u, 'int2'],
  [/^(?:integer|serial|int|int4|serial4)$/u, 'int4'],
  [/^(?:bigint|bigserial|int8|serial8)$/u, 'int8'],
  [/^(?:numeric|decimal)\b/u, 'numeric'],
  [/^(?:real|float4)$/u, 'float4'],
  [/^(?:double precision|float8)$/u, 'float8'],
  [/^bool(?:ean)?$/u, 'boolean'],
  [/^uuid$/u, 'uuid'],
  [/^timestamp/u, 'timestamp'],
  [/^date$/u, 'date'],
  [/^(?:text|citext|varchar|character varying|char|character)\b/u, 'text'],
]

/** How to check values of this column; `undefined`: nothing to check against, it is unfit for the cursor and id. */
export function columnKind(column: AnyPgColumn): ColumnKind | undefined {
  if (column.dimensions > 0) return undefined
  if (column.columnType === 'PgEnumColumn' || column.columnType === 'PgEnumObjectColumn') return 'enum'
  const type = column.getSQLType().toLowerCase()
  return KINDS.find(([pattern]) => pattern.test(type))?.[1]
}

/** Fractional-second digits of a time column; without a number Postgres stores six. */
export function timestampPrecision(column: AnyPgColumn): number {
  const digits = /\((?<digits>\d+)\)/u.exec(column.getSQLType())?.groups?.digits
  return digits === undefined ? 6 : Number(digits)
}

const INTEGERS = {
  int2: [-32_768n, 32_767n],
  int4: [-2_147_483_648n, 2_147_483_647n],
  int8: [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n],
} as const

const NUMERIC = /^(?:-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,3})?|NaN|-?Infinity)$/iu
const SPECIAL_FLOATS: ReadonlySet<Scalar> = new Set(['NaN', 'Infinity', '-Infinity'])
const UUID = /^[\da-f]{8}-?(?:[\da-f]{4}-?){3}[\da-f]{12}$/iu
const FLOAT4_MAX = 3.402_823_466e38
const FLOAT4_MIN = 1.4e-45

/** Whether Postgres will accept this value as a parameter for the column. */
export function fits(column: AnyPgColumn, value: Scalar): boolean {
  const kind = columnKind(column)
  switch (kind) {
    case 'int2':
    case 'int4':
    case 'int8': {
      const text = String(value)
      if (!/^-?\d{1,19}$/u.test(text)) return false
      const [min, max] = INTEGERS[kind]
      const number = BigInt(text)
      return number >= min && number <= max
    }
    case 'numeric': {
      const text = String(value)
      return typeof value !== 'boolean' && text.length <= 1000 && NUMERIC.test(text)
    }
    case 'float8': {
      return typeof value === 'number' || SPECIAL_FLOATS.has(value)
    }
    case 'float4': {
      if (typeof value !== 'number') return SPECIAL_FLOATS.has(value)
      return value === 0 || (Math.abs(value) >= FLOAT4_MIN && Math.abs(value) <= FLOAT4_MAX)
    }
    case 'boolean': {
      return typeof value === 'boolean'
    }
    case 'uuid': {
      return typeof value === 'string' && UUID.test(value)
    }
    case 'timestamp':
    case 'date': {
      return typeof value === 'string' && isCalendarStamp(value)
    }
    case 'enum': {
      return typeof value === 'string' && (column.enumValues?.includes(value) ?? false)
    }
    default: {
      /* A custom type of unknown kind occurs only for an id in `selectedIds`: a string without NUL, the rest is up to the project. */
      return typeof value === 'string' && !value.includes('\u0000')
    }
  }
}

/** What to select as the cursor value. `bigint` and `numeric` that drizzle returns as a JS number or its own object lose the far digits,
 *  and rows at page boundaries would be lost: such columns are read as the database's own text. */
export function cursorSelection(column: AnyPgColumn): AnyPgColumn | SQL {
  const kind = columnKind(column)
  const lossy = (kind === 'int8' || kind === 'numeric') && !/^(?:string|bigint)/u.test(column.dataType)
  return lossy ? sql`${column}::text` : column
}

/** Result row value → what goes into the cursor and comes back as a parameter. */
export function toScalar(column: AnyPgColumn, value: unknown): Scalar | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  /* A custom type returns an object (money etc.): it goes to the database as whatever its `toDriver` returns. */
  const driver: unknown = Reflect.apply(column.mapToDriverValue, column, [value])
  return typeof driver === 'string' || typeof driver === 'number' ? driver : String(driver)
}

/** Value from the URL → what the column expects: a number for numeric ones. `undefined`: does not fit. */
export function idValue(column: AnyPgColumn, text: string): string | number | undefined {
  if (!fits(column, text)) return undefined
  return column.dataType.startsWith('number') ? Number(text) : text
}

/** The column's property name in its table: the id is read from rows by it. */
export function columnKey(column: AnyPgColumn): string {
  const columns = getColumns(getColumnTable<PgTable>(column))
  const entry = Object.entries(columns).find(([, other]) => other.name === column.name)
  if (entry === undefined) throw new Error(`[nuxt-stack] колонка ${column.name} не из таблицы: id должен быть колонкой`)
  return entry[0]
}

/** Whether this is the same column: on a table alias, accessing it yields a new object. */
export const isSameColumn = (left: Column, right: Column): boolean =>
  left.name === right.name && getColumnTable(left) === getColumnTable(right)
