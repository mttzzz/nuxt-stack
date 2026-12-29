import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { z } from 'zod'

import { say } from '../words/lists/index.ts'
import { idValue } from './columns.ts'
import { parseFilterDay } from './dates.ts'

/* URL FILTERS. A list arrives as repeated keys (`?status=a&status=b`) or comma-separated. */

const parts = z.union([z.string(), z.array(z.string())]).transform((raw) =>
  (Array.isArray(raw) ? raw : [raw])
    .flatMap((part) => part.split(','))
    .map((part) => part.trim())
    .filter(Boolean),
)

/** Each list value goes through `read`; one that cannot be read is a request error. */
const listOf = <T>(read: (part: string) => T | undefined) =>
  parts.transform((values, context): T[] => {
    const result: T[] = []
    for (const part of values) {
      const value = read(part)
      if (value === undefined) {
        context.issues.push({ code: 'custom', message: say.badValue(part), input: part })
        return z.NEVER
      }
      result.push(value)
    }
    return result
  })

type Member<T> = T extends readonly (infer V)[] ? V : T[keyof T]

/** Values from an enumeration: an array (`column.enumValues`, `as const`) or an object `{ a: 'a' }`. */
export function enumArray<const T extends readonly string[] | Readonly<Record<string, string>>>(values: T) {
  const allowed = new Set<string>(Object.values(values))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- membership is checked against the same set */
  return listOf((part) => (allowed.has(part) ? (part as Member<T>) : undefined))
}

/** Type of an id in the URL: a number for a numeric column. */
export type IdValue<TColumn extends AnyPgColumn> = TColumn['_']['data'] extends number ? number : string

/** Ids as a list. Given a column, each value is checked against its type (`int4`, `uuid`…): else a foreign value is a 500 from Postgres. */
export function idArray(): z.ZodType<string[], string | string[]>
export function idArray<TColumn extends AnyPgColumn>(column: TColumn): z.ZodType<IdValue<TColumn>[], string | string[]>
export function idArray(column?: AnyPgColumn): z.ZodType<(string | number)[], string | string[]> {
  return column === undefined ? listOf((part) => part) : listOf((part) => idValue(column, part))
}

/** `true` and `false` as a list; both together are a valid input meaning "either". */
export function boolArray() {
  const flags = listOf((part) => (part === 'true' ? true : part === 'false' ? false : undefined))
  return flags.transform((values) => [...new Set(values)])
}

const INT4_MIN = -2_147_483_648
const INT4_MAX = 2_147_483_647

/** Integer from the URL, always within `int4` bounds. */
export function intFilter({ min = INT4_MIN, max = INT4_MAX }: { min?: number; max?: number } = {}) {
  return z
    .string()
    .regex(/^-?\d+$/u, say.notInteger)
    .transform(Number)
    .pipe(z.number().min(Math.max(min, INT4_MIN)).max(Math.min(max, INT4_MAX)))
}

const day = z.string().refine((value) => parseFilterDay(value) !== undefined, say.badDay)

type RangeKey<P extends string, Side extends 'From' | 'To'> = P extends '' ? `date${Side}` : `${P}${Side}`

/** Date range key pair: `dateFrom`, `dateTo`; with a name, `<name>From`, `<name>To`. For the filter schema: `...dateRange().shape`. */
export function dateRange<const P extends string = ''>(prefix?: P) {
  const name = prefix ?? 'date'
  const shape = { [`${name}From`]: day.optional(), [`${name}To`]: day.optional() }
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the keys are built from the same name */
  return z.object(shape as Record<RangeKey<P, 'From'> | RangeKey<P, 'To'>, z.ZodOptional<typeof day>>)
}
