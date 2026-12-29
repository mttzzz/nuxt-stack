/* THE DAYS OF A CHANGED ROW, by which a page of one month sleeps through a change in another. A day is a number, days since 1970: `[from, to, from, to]`
   without gaps inside of a pair, both ends included. Pure: the server and the tab import it. `undefined` is always "any day". */

export type Days = readonly number[]

/** The key of a row of the log under which its days stand: no column of a project is called so. */
export const DAYS = '@days'

/** More pairs than this are joined over their smallest gaps: a page that is read once too often is better than a long message. */
const PAIRS_MAX = 8
const DAY_MS = 86_400_000

/** `2026-12-01`; anything else is `NaN`, which is no day to compare with. */
const dayOf = (text: string): number => Date.parse(`${text}T00:00:00Z`) / DAY_MS

export const textOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

/** What a trigger has written: `{[20788,20789),[20801,20804)}`, the end of each not included. */
export function daysOfRow(row: Readonly<Record<string, unknown>>): Days | undefined {
  const { [DAYS]: text } = row
  if (typeof text !== 'string') return undefined
  return Array.from(text.matchAll(/(?<from>-?\d+),(?<end>-?\d+)/gu), ({ groups }) => [
    Number(groups!.from),
    Number(groups!.end) - 1,
  ]).flat()
}

/** All of them together, in order. */
export function united(all: readonly Days[]): Days {
  const pairs = all
    .flatMap((days) => Array.from({ length: days.length / 2 }, (_, at) => [days[2 * at]!, days[2 * at + 1]!] as const))
    .toSorted(([one], [other]) => one - other)
  const joined: [from: number, to: number][] = []
  for (const [from, to] of pairs) {
    const last = joined.at(-1)
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else joined.push([from, to])
  }
  while (joined.length > PAIRS_MAX) {
    const gaps = joined.slice(1).map(([from], at) => from - joined[at]![1])
    const at = gaps.indexOf(Math.min(...gaps))
    joined.splice(at, 2, [joined[at]![0], joined[at + 1]![1]])
  }
  return joined.flat()
}

/** Of a message. `at` is on every change of a table and on nothing a project tells itself, whose `days` may be anything. */
export function daysOf(data: { readonly days?: unknown; readonly at?: unknown }): Days | undefined {
  const { days, at } = data
  const isOurs = typeof at === 'string' && Array.isArray(days) && days.length > 0 && days.length % 2 === 0
  return isOurs && days.every((day) => typeof day === 'number') ? days : undefined
}

/** Is one of them among the days a page shows? Of a page that does not name days as it should it cannot be denied. */
export function isAmong(days: Days, [first, last]: readonly [first: string, last: string]): boolean {
  const from = dayOf(first)
  const to = dayOf(last)
  if (!(from <= to)) return true
  return days.some((start, at) => at % 2 === 0 && start <= to && days[at + 1]! >= from)
}
