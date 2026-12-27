/* The dates of the voice parts as people read them: «26 дек.», «26 дек., 21:40»; the year only when it is not this one. The chat has the
   time alone inside a bubble and the day in a pill of its own. */

const two = (value: number): string => String(value).padStart(2, '0')

/** The day of a moment in the person's zone: `2026-12-27`. */
export function dayOf(moment: string | Date): string {
  const at = new Date(moment)
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}

/** The words of a day pill: «Сегодня», «Вчера», «24 декабря». */
export function pillWords(day: string, now = new Date()): string {
  if (day === dayOf(now)) return 'Сегодня'
  if (day === dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Вчера'
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: year === now.getFullYear() ? undefined : 'numeric',
  })
}

/** «16:20». */
export const timeWords = (iso: string): string =>
  new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })

const yearOf = (date: Date): 'numeric' | undefined =>
  date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'

/** `YYYY-MM-DD`: a day without a time, the same in every zone. */
export function dayWords(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  const at = new Date(year, month - 1, date)
  return at.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: yearOf(at) })
}

/** An ISO moment, in the person's zone. */
export function momentWords(iso: string): string {
  const at = new Date(iso)
  return at.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: yearOf(at),
    hour: '2-digit',
    minute: '2-digit',
  })
}
