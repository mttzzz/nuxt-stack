/* CALENDAR AND ZONES without `drizzle-orm`: days are needed by server list conditions
 * and by date presets, which the browser reads too. */

export interface Day {
  year: number
  month: number
  day: number
}

const DAY = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u

/** `Date.UTC` reads years 0–99 as 1900s. */
function utc({ year, month, day }: Day): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getTime()
}

/** A day from parts that may go beyond the month and year: `day: 0` is the last day of the previous month. */
export function calendarDay(parts: Day): Day {
  const date = new Date(utc(parts))
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/** A `YYYY-MM-DD` day that exists in the calendar. */
export function parseDay(text: string): Day | undefined {
  const groups = DAY.exec(text)?.groups
  if (groups === undefined) return undefined
  const day = { year: Number(groups.year), month: Number(groups.month), day: Number(groups.day) }
  if (day.year < 1) return undefined
  /* `setUTCFullYear` silently turns February 30 into March. */
  return new Date(utc(day)).toISOString().startsWith(text) ? day : undefined
}

/** An invalid zone means UTC: the zone comes from the URL. */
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

/** How far the zone's wall clock is ahead of UTC at this instant. */
function offsetAt(format: Intl.DateTimeFormat, instant: number): number {
  const parts = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]))
  const { year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0 } = parts
  return utc({ year, month, day }) + ((hour * 60 + minute) * 60 + second) * 1000 - instant
}

/** Start of the day in the zone. A nonexistent midnight (clocks moved at 00:00) maps to the first hour
 * of the day; a repeated one, to the first of the two. */
export function startOfDay(day: Day, zone: string | null | undefined): Date {
  const wall = utc(day)
  const format = zoneFormat(zone)
  if (format === undefined) return new Date(wall)
  const before = offsetAt(format, wall - 86_400_000)
  const after = offsetAt(format, wall + 86_400_000)
  const matching = [wall - before, wall - after].filter((instant) => offsetAt(format, instant) === wall - instant)
  return new Date(matching.length > 0 ? Math.min(...matching) : wall - before)
}

/** What day it is now in the zone. */
export function dayAt(instant: Date, zone: string | null | undefined): Day {
  const time = instant.getTime()
  const format = zoneFormat(zone)
  const wall = new Date(format === undefined ? time : time + offsetAt(format, time))
  return { year: wall.getUTCFullYear(), month: wall.getUTCMonth() + 1, day: wall.getUTCDate() }
}
