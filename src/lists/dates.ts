import { type SQL, and, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

import { refuseQuery } from './refusal.ts'
import { calendarDay, type Day, parseDay, startOfDay } from './zone.ts'

/* ДНИ И МОМЕНТЫ. Правая граница — «раньше следующего дня»: `between` до полуночи терял последний день. */

const STAMP =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[ T](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](?<offset>\d{2})(?::?[0-5]\d){0,2})?)?$/u

/** Дата или время, которые Postgres разберёт: вид `toISOString` и текст самой базы. */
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

/* Годы дальше этих превращают границу в текст, который Postgres не примет: год ноль, год из пяти цифр. */
export function parseFilterDay(text: string): Day | undefined {
  const day = parseDay(text)
  return day !== undefined && day.year >= 1000 && day.year <= 9998 ? day : undefined
}

/** `'date'` — дата без времени (в колонке времени лежит полночью UTC); `{ moment }` — момент, дни которого считаются в этой зоне. */
export type DateKind<Context = never> = 'date' | { moment: string | ((context: Context) => string | null | undefined) }

export interface DateRange<TBound = string | Date> {
  /** `YYYY-MM-DD` — с начала этого дня; `Date` — готовая граница момента, включительно. */
  from?: TBound | null | undefined
  /** `YYYY-MM-DD` — по конец этого дня; `Date` — готовая граница момента, не включительно. */
  to?: TBound | null | undefined
}

/** Момент, с которого день `side: 'from'` начался или `side: 'to'` уже кончился. */
function edgeOf(value: string, side: 'from' | 'to', zone: string | null | undefined): Date {
  const parsed = parseFilterDay(value)
  if (parsed === undefined) refuseQuery('Дата фильтра — в виде ГГГГ-ММ-ДД')
  return startOfDay(side === 'from' ? parsed : calendarDay({ ...parsed, day: parsed.day + 1 }), zone)
}

/**
 * Дни `YYYY-MM-DD` — моментами `[from, to)`: день `to` входит целиком. Для сервиса, который фильтрует сам; пустая граница пропущена,
 * негодный день — 400, негодная зона — UTC. У пресета то же отдаёт `presetBounds`.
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
    /* Момент на колонке без времени Postgres обрезает до дня по UTC, а «дату без времени» моменты чужой зоны сдвигают на соседний
       день: в обоих случаях суммы неверны молча. */
    if (kind === 'date' || column.getSQLType() === 'date') {
      throw new Error(
        "[nuxt-stack] dateRangeWhere: границы Date — только для моментов (колонка времени и kind: { moment }). Для дат без времени передайте дни 'YYYY-MM-DD', у пресета — presetDays(…)",
      )
    }
    return sql`${column} ${operator} ${value.toISOString()}`
  }
  /* У колонки `date` зоны нет: Postgres отбросил бы время и взял день полуночи, то есть предыдущий восточнее Гринвича. */
  const start = edgeOf(value, side, column.getSQLType() === 'date' ? undefined : zone)
  return sql`${column} ${operator} ${start.toISOString()}`
}

/** Условие «дата в диапазоне»; обе границы пусты — `undefined`. */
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
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- типы перегрузок: функция или строка */
    zone = typeof moment === 'function' ? moment(context) : (moment as string | null | undefined)
  }
  const kindName = kind === 'date' ? 'date' : 'moment'
  return and(
    from ? bound(column, from, 'from', zone, kindName) : undefined,
    to ? bound(column, to, 'to', zone, kindName) : undefined,
  )
}
