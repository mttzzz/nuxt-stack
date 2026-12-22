import { type Column, getColumns, getColumnTable, type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'

import { isCalendarStamp } from './dates.ts'

/* КОЛОНКА И ЗНАЧЕНИЕ ИЗ ЗАПРОСА. Курсор и id приходят от клиента, а Postgres на негодное значение отвечает ошибкой, то есть 500: значение
   сверяется с типом колонки до запроса. */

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

/* По SQL-типу, а не по классу колонки: так свой `customType` с `numeric(20,4)` или `citext` годится без настройки. */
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

/** Как сверять значения этой колонки; `undefined` — сверить нечем, курсору и id она не годится. */
export function columnKind(column: AnyPgColumn): ColumnKind | undefined {
  if (column.dimensions > 0) return undefined
  if (column.columnType === 'PgEnumColumn' || column.columnType === 'PgEnumObjectColumn') return 'enum'
  const type = column.getSQLType().toLowerCase()
  return KINDS.find(([pattern]) => pattern.test(type))?.[1]
}

/** Знаков после секунды у колонки времени; без числа Postgres хранит шесть. */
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

/** Примет ли Postgres это значение параметром для колонки. */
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
      /* Свой тип без известного вида бывает только у id в `selectedIds`: строка без NUL, остальное — дело проекта. */
      return typeof value === 'string' && !value.includes('\u0000')
    }
  }
}

/** Что выбрать значением курсора. `bigint` и `numeric`, которые drizzle отдаёт числом JS или своим объектом, теряют дальние цифры, и
 *  строки на стыке страниц пропадали бы: такие берутся текстом самой базы. */
export function cursorSelection(column: AnyPgColumn): AnyPgColumn | SQL {
  const kind = columnKind(column)
  const lossy = (kind === 'int8' || kind === 'numeric') && !/^(?:string|bigint)/u.test(column.dataType)
  return lossy ? sql`${column}::text` : column
}

/** Значение строки результата → то, что ляжет в курсор и вернётся параметром. */
export function toScalar(column: AnyPgColumn, value: unknown): Scalar | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  /* Свой тип отдаёт объект (деньги и т. п.): в базу он уходит тем, что вернёт его `toDriver`. */
  const driver: unknown = Reflect.apply(column.mapToDriverValue, column, [value])
  return typeof driver === 'string' || typeof driver === 'number' ? driver : String(driver)
}

/** Значение из адреса → то, что ждёт колонка: у числовых — число. `undefined` — не подходит. */
export function idValue(column: AnyPgColumn, text: string): string | number | undefined {
  if (!fits(column, text)) return undefined
  return column.dataType.startsWith('number') ? Number(text) : text
}

/** Имя свойства колонки в её таблице: по нему у строк берётся id. */
export function columnKey(column: AnyPgColumn): string {
  const columns = getColumns(getColumnTable<PgTable>(column))
  const entry = Object.entries(columns).find(([, other]) => other.name === column.name)
  if (entry === undefined) throw new Error(`[nuxt-stack] колонка ${column.name} не из таблицы: id должен быть колонкой`)
  return entry[0]
}

/** Та же ли это колонка: у псевдонима таблицы обращение к ней даёт новый объект. */
export const isSameColumn = (left: Column, right: Column): boolean =>
  left.name === right.name && getColumnTable(left) === getColumnTable(right)
