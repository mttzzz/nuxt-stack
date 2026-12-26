/* The dates of the voice parts as people read them: «26 дек.», «26 дек., 21:40»; the year only when it is not this one. */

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
