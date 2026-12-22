import { type SQL, and, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

import { refuseQuery } from './refusal.ts'

/* ДНИ И МОМЕНТЫ. Правая граница — «раньше следующего дня»: `between` до полуночи терял последний день. */

export interface Day {
  year: number
  month: number
  day: number
}

const DAY = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u
const STAMP =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[ T](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](?<offset>\d{2})(?::?[0-5]\d){0,2})?)?$/u

/** `Date.UTC` читает годы 0–99 как 1900-е. */
function utc({ year, month, day }: Day): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getTime()
}

/** День `YYYY-MM-DD`, который есть в календаре. */
export function parseDay(text: string): Day | undefined {
  const groups = DAY.exec(text)?.groups
  if (groups === undefined) return undefined
  const day = { year: Number(groups.year), month: Number(groups.month), day: Number(groups.day) }
  if (day.year < 1) return undefined
  /* 30 февраля `setUTCFullYear` молча превращает в март. */
  return new Date(utc(day)).toISOString().startsWith(text) ? day : undefined
}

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

function nextDay(day: Day): Day {
  const date = new Date(utc(day) + 86_400_000)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/** Негодная зона — UTC: она приходит из адреса. */
function zoneFormat(zone: string | null | undefined): Intl.DateTimeFormat | undefined {
  if (zone === null || zone === undefined || zone === '') return undefined
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
  } catch {
    return undefined
  }
}

/** Насколько стенные часы зоны впереди UTC в этот момент. */
function offsetAt(format: Intl.DateTimeFormat, instant: number): number {
  const parts = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]))
  const { year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0 } = parts
  return utc({ year, month, day }) + ((hour * 60 + minute) * 60 + second) * 1000 - instant
}

/** Начало дня в зоне. Полуночи, которой нет (часы перевели в 00:00), соответствует первый час дня; повторённой — первая из двух. */
export function startOfDay(day: Day, zone: string | null | undefined): Date {
  const wall = utc(day)
  const format = zoneFormat(zone)
  if (format === undefined) return new Date(wall)
  const before = offsetAt(format, wall - 86_400_000)
  const after = offsetAt(format, wall + 86_400_000)
  const matching = [wall - before, wall - after].filter((instant) => offsetAt(format, instant) === wall - instant)
  return new Date(matching.length > 0 ? Math.min(...matching) : wall - before)
}

/** `'date'` — дата без времени (в колонке времени лежит полночью UTC); `{ moment }` — момент, дни которого считаются в этой зоне. */
export type DateKind<Context = never> = 'date' | { moment: string | ((context: Context) => string | null | undefined) }

export interface DateRange {
  /** `YYYY-MM-DD` — с начала этого дня; `Date` — готовая граница, включительно. */
  from?: string | Date | null | undefined
  /** `YYYY-MM-DD` — по конец этого дня; `Date` — готовая граница, не включительно. */
  to?: string | Date | null | undefined
}

function bound(column: AnyPgColumn, value: string | Date, side: 'from' | 'to', zone: string | null | undefined): SQL {
  const operator = side === 'from' ? sql`>=` : sql`<`
  if (value instanceof Date) return sql`${column} ${operator} ${value.toISOString()}`
  const parsed = parseFilterDay(value)
  if (parsed === undefined) refuseQuery('Дата фильтра — в виде ГГГГ-ММ-ДД')
  const day = side === 'from' ? parsed : nextDay(parsed)
  /* У колонки `date` зоны нет: Postgres отбросил бы время и взял день полуночи, то есть предыдущий восточнее Гринвича. */
  const start = startOfDay(day, column.getSQLType() === 'date' ? undefined : zone)
  return sql`${column} ${operator} ${start.toISOString()}`
}

/** Условие «дата в диапазоне»; обе границы пусты — `undefined`. */
export function dateRangeWhere(
  column: AnyPgColumn,
  range: DateRange & { kind: 'date' | { moment: string | null | undefined } },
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
  return and(from ? bound(column, from, 'from', zone) : undefined, to ? bound(column, to, 'to', zone) : undefined)
}
