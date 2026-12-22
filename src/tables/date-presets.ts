/* ПРЕСЕТЫ ДАТ, один словарь браузера и сервера. В адресе и в запросе едет токен, а дни считаются на каждом запросе: сохранённое
   «Сегодня» завтра покажет завтра. Без Vue и `drizzle-orm`. */

import { calendarDay, type Day, dayAt, startOfDay } from '../lists/zone.ts'

/** Порядок — порядок кнопок редактора. */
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

/* Начало периода и конец (не включая) — в единицах от сегодняшнего дня, месяца, квартала или года. */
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

/* Первый день периода и первый день после него; вышедшие за месяц дни и за год месяцы переносит календарь. */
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
 * Первый и последний день периода, `YYYY-MM-DD`. «Сегодня» — день зоны `zone`; негодная или пустая зона — UTC. Для колонки без
 * времени: `dateRangeWhere(column, { ...presetDays(…), kind: 'date' })`.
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
 * Границы периода `[from, to)` в моментах: полночи зоны `zone`. Для колонки времени:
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
