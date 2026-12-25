/* DATE PRESETS, one dictionary for the browser and the server. The URL and the request carry a token,
   and the days are computed on every request: a saved «Сегодня» will show tomorrow when tomorrow comes.
   No Vue or `drizzle-orm`. */

import { calendarDay, type Day, dayAt, startOfDay } from '../lists/zone.ts'

/** The order is the order of the editor's buttons. */
export const DATE_PRESET_VALUES = [
  'today',
  'yesterday',
  'last7d',
  'thisMonth',
  'prevMonth',
  'thisQuarter',
  'prevQuarter',
  'thisYear',
  'prevYear',
] as const

export type DatePreset = (typeof DATE_PRESET_VALUES)[number]

export const DATE_PRESET_LABELS: Record<DatePreset, string> = {
  today: 'Сегодня',
  yesterday: 'Вчера',
  last7d: 'Последние 7 дней',
  thisMonth: 'Текущий месяц',
  prevMonth: 'Прошлый месяц',
  thisQuarter: 'Текущий квартал',
  prevQuarter: 'Прошлый квартал',
  thisYear: 'Текущий год',
  prevYear: 'Прошлый год',
}

export function isDatePreset(value: unknown): value is DatePreset {
  return (DATE_PRESET_VALUES as readonly unknown[]).includes(value)
}

/* Period start and end (exclusive), in units counted from the current day, month, quarter or year. */
const PERIODS: Record<DatePreset, [unit: 'day' | 'month' | 'quarter' | 'year', from: number, to: number]> = {
  today: ['day', 0, 1],
  yesterday: ['day', -1, 0],
  last7d: ['day', -6, 1],
  thisMonth: ['month', 0, 1],
  prevMonth: ['month', -1, 0],
  thisQuarter: ['quarter', 0, 1],
  prevQuarter: ['quarter', -1, 0],
  thisYear: ['year', 0, 1],
  prevYear: ['year', -1, 0],
}

/* The first day of the period and the first day after it; the calendar carries over days that fall
   outside the month and months that fall outside the year. */
function periodOf(preset: DatePreset, { year, month, day }: Day): [Day, Day] {
  const [unit, from, to] = PERIODS[preset]
  const at = (offset: number): Day => {
    if (unit === 'day') return { year, month, day: day + offset }
    if (unit === 'year') return { year: year + offset, month: 1, day: 1 }
    const first = unit === 'month' ? month + offset : month - ((month - 1) % 3) + 3 * offset
    return { year, month: first, day: 1 }
  }
  return [at(from), at(to)]
}

const text = ({ year, month, day }: Day) =>
  `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

/**
 * The first and last day of the period, `YYYY-MM-DD`. "Today" is the day in zone `zone`; an invalid or empty zone means UTC.
 * For a column without time: `dateRangeWhere(column, { ...presetDays(…), kind: 'date' })`.
 */
export function presetDays(
  preset: DatePreset,
  zone: string | null | undefined,
  now: Date = new Date(),
): { from: string; to: string } {
  const [first, after] = periodOf(preset, dayAt(now, zone))
  return { from: text(calendarDay(first)), to: text(calendarDay({ ...after, day: after.day - 1 })) }
}

/**
 * The period bounds `[from, to)` as moments: midnights of zone `zone`. For a time column:
 * `dateRangeWhere(column, { ...presetBounds(…), kind: { moment: zone } })`.
 */
export function presetBounds(
  preset: DatePreset,
  zone: string | null | undefined,
  now: Date = new Date(),
): { from: Date; to: Date } {
  const [first, after] = periodOf(preset, dayAt(now, zone))
  return { from: startOfDay(calendarDay(first), zone), to: startOfDay(calendarDay(after), zone) }
}
