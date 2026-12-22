import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { z } from 'zod'

import { idValue } from './columns.ts'
import { parseFilterDay } from './dates.ts'

/* ФИЛЬТРЫ АДРЕСА. Список приходит повторёнными ключами (`?status=a&status=b`) или через запятую. */

const parts = z.union([z.string(), z.array(z.string())]).transform((raw) =>
  (Array.isArray(raw) ? raw : [raw])
    .flatMap((part) => part.split(','))
    .map((part) => part.trim())
    .filter(Boolean),
)

/** Каждое значение списка через `read`; не прочитанное — ошибка запроса. */
const listOf = <T>(read: (part: string) => T | undefined) =>
  parts.transform((values, context): T[] => {
    const result: T[] = []
    for (const part of values) {
      const value = read(part)
      if (value === undefined) {
        context.issues.push({ code: 'custom', message: `Недопустимое значение: ${part}`, input: part })
        return z.NEVER
      }
      result.push(value)
    }
    return result
  })

type Member<T> = T extends readonly (infer V)[] ? V : T[keyof T]

/** Значения из перечисления: массив (`column.enumValues`, `as const`) или объект `{ a: 'a' }`. */
export function enumArray<const T extends readonly string[] | Readonly<Record<string, string>>>(values: T) {
  const allowed = new Set<string>(Object.values(values))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- членство проверено тем же набором */
  return listOf((part) => (allowed.has(part) ? (part as Member<T>) : undefined))
}

/** Тип id в адресе: у числовой колонки — число. */
export type IdValue<TColumn extends AnyPgColumn> = TColumn['_']['data'] extends number ? number : string

/** Id списком. С колонкой значение сверяется с её типом (`int4`, `uuid`…): иначе чужое значение — 500 от Postgres. */
export function idArray(): z.ZodType<string[], string | string[]>
export function idArray<TColumn extends AnyPgColumn>(column: TColumn): z.ZodType<IdValue<TColumn>[], string | string[]>
export function idArray(column?: AnyPgColumn): z.ZodType<(string | number)[], string | string[]> {
  return column === undefined ? listOf((part) => part) : listOf((part) => idValue(column, part))
}

/** `true` и `false` списком; оба сразу — законный вход «любое из». */
export function boolArray() {
  const flags = listOf((part) => (part === 'true' ? true : part === 'false' ? false : undefined))
  return flags.transform((values) => [...new Set(values)])
}

const INT4_MIN = -2_147_483_648
const INT4_MAX = 2_147_483_647

/** Целое из адреса, всегда в границах `int4`. */
export function intFilter({ min = INT4_MIN, max = INT4_MAX }: { min?: number; max?: number } = {}) {
  return z
    .string()
    .regex(/^-?\d+$/u, 'Ожидается целое число')
    .transform(Number)
    .pipe(z.number().min(Math.max(min, INT4_MIN)).max(Math.min(max, INT4_MAX)))
}

const day = z.string().refine((value) => parseFilterDay(value) !== undefined, 'Дата — в виде ГГГГ-ММ-ДД')

type RangeKey<P extends string, Side extends 'From' | 'To'> = P extends '' ? `date${Side}` : `${P}${Side}`

/** Пара ключей диапазона дат: `dateFrom` и `dateTo`, с именем — `<имя>From` и `<имя>To`. Для схемы фильтров: `...dateRange().shape`. */
export function dateRange<const P extends string = ''>(prefix?: P) {
  const name = prefix ?? 'date'
  const shape = { [`${name}From`]: day.optional(), [`${name}To`]: day.optional() }
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ключи собраны из того же имени */
  return z.object(shape as Record<RangeKey<P, 'From'> | RangeKey<P, 'To'>, z.ZodOptional<typeof day>>)
}
