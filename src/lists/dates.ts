import { type SQL, and, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

import { say } from '../words/lists/index.ts'
import { refuseQuery } from './refusal.ts'
import { calendarDay, type Day, parseDay, startOfDay } from './zone.ts'

/* DAYS AND INSTANTS. The right bound is "earlier than the next day": `between` up to midnight lost the last day. */

const STAMP =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[ T](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](?<offset>\d{2})(?::?[0-5]\d){0,2})?)?$/u

/** A date or time that Postgres will parse: the `toISOString` form and the database's own text. */
export function isCalendarStamp(text: string): boolean {
  if (text === 'infinity' || text === '-infinity') return true
  const groups = STAMP.exec(text)?.groups
  if (groups === undefined) return false
  const { date = '', hour = '0', minute = '0', second = '0', offset = '0' } = groups
  return (
    parseDay(date) !== undefined &&
    Number(hour) <= 23 &&
    Number(minute) <= 59 &&
    Number(second) <= 59 &&
    Number(offset) <= 15
  )
}

/* Years beyond these turn a bound into text that Postgres will not accept: year zero, a five-digit year. */
export function parseFilterDay(text: string): Day | undefined {
  const day = parseDay(text)
  return day !== undefined && day.year >= 1000 && day.year <= 9998 ? day : undefined
}

/** `'date'` is a date without time (midnight UTC in a time column); `{ moment }` is a moment whose days are counted in this zone. */
export type DateKind<Context = never> = 'date' | { moment: string | ((context: Context) => string | null | undefined) }

export interface DateRange<TBound = string | Date> {
  /** `YYYY-MM-DD`: from the start of this day; `Date`: a ready-made moment bound, inclusive. */
  from?: TBound | null | undefined
  /** `YYYY-MM-DD`: through the end of this day; `Date`: a ready-made moment bound, exclusive. */
  to?: TBound | null | undefined
}

/** The moment from which the day has started (`side: 'from'`) or has already ended (`side: 'to'`). */
function edgeOf(value: string, side: 'from' | 'to', zone: string | null | undefined): Date {
  const parsed = parseFilterDay(value)
  if (parsed === undefined) refuseQuery(say.badDate)
  return startOfDay(side === 'from' ? parsed : calendarDay({ ...parsed, day: parsed.day + 1 }), zone)
}

/**
 * `YYYY-MM-DD` days as moments `[from, to)`: the `to` day is included in full. For a service that does its
 * own filtering; an empty bound is omitted, an invalid day is a 400, an invalid zone means UTC.
 * For a preset, `presetBounds` returns the same.
 */
export function dayBounds(
  { from, to }: DateRange<string>,
  zone: string | null | undefined,
): { from?: Date; to?: Date } {
  return { ...(from && { from: edgeOf(from, 'from', zone) }), ...(to && { to: edgeOf(to, 'to', zone) }) }
}

function bound(
  column: AnyPgColumn,
  value: string | Date,
  side: 'from' | 'to',
  zone: string | null | undefined,
  kind: 'date' | 'moment',
): SQL {
  const operator = side === 'from' ? sql`>=` : sql`<`
  if (value instanceof Date) {
    /* On a column without time Postgres truncates a moment to its UTC day, and moments from another zone shift
       a "date without time" to the adjacent day: in both cases the sums are silently wrong. */
    if (kind === 'date' || column.getSQLType() === 'date') {
      throw new Error(
        "[nuxt-stack] dateRangeWhere: границы Date — только для моментов (колонка времени и kind: { moment }). Для дат без времени передайте дни 'YYYY-MM-DD', у пресета — presetDays(…)",
      )
    }
    return sql`${column} ${operator} ${value.toISOString()}`
  }
  /* A `date` column has no zone: Postgres would drop the time and use midnight's day, i.e. the previous one east of Greenwich. */
  const start = edgeOf(value, side, column.getSQLType() === 'date' ? undefined : zone)
  return sql`${column} ${operator} ${start.toISOString()}`
}

/** The "date in range" condition; `undefined` if both bounds are empty. */
export function dateRangeWhere(
  column: AnyPgColumn,
  range: DateRange<string> & { kind: 'date' | { moment: string | null | undefined } },
): SQL | undefined
export function dateRangeWhere(
  column: AnyPgColumn,
  range: DateRange & { kind: { moment: string | null | undefined } },
): SQL | undefined
export function dateRangeWhere<Context>(
  column: AnyPgColumn,
  range: DateRange & { kind: { moment: (context: Context) => string | null | undefined } },
  context: Context,
): SQL | undefined
export function dateRangeWhere(
  column: AnyPgColumn,
  range: DateRange & { kind: 'date' | { moment: unknown } },
  context?: unknown,
): SQL | undefined {
  const { from, to, kind } = range
  let zone: string | null | undefined
  if (kind !== 'date') {
    const moment = kind.moment
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- overload types: a function or a string */
    zone = typeof moment === 'function' ? moment(context) : (moment as string | null | undefined)
  }
  const kindName = kind === 'date' ? 'date' : 'moment'
  return and(
    from ? bound(column, from, 'from', zone, kindName) : undefined,
    to ? bound(column, to, 'to', zone, kindName) : undefined,
  )
}
