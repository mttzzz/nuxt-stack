/* КАЛЕНДАРЬ И ЗОНЫ без `drizzle-orm`: дни нужны и условиям списков на сервере, и пресетам дат, которые читает ещё и браузер. */

export interface Day {
  year: number
  month: number
  day: number
}

const DAY = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u

/** `Date.UTC` читает годы 0–99 как 1900-е. */
function utc({ year, month, day }: Day): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getTime()
}

/** День по частям, которые могут выходить за месяц и год: `day: 0` — последний день прошлого месяца. */
export function calendarDay(parts: Day): Day {
  const date = new Date(utc(parts))
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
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

/** Какой сейчас день в зоне. */
export function dayAt(instant: Date, zone: string | null | undefined): Day {
  const time = instant.getTime()
  const format = zoneFormat(zone)
  const wall = new Date(format === undefined ? time : time + offsetAt(format, time))
  return { year: wall.getUTCFullYear(), month: wall.getUTCMonth() + 1, day: wall.getUTCDate() }
}
