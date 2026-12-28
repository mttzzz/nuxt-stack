/* SUMS that only grow: in a tab, in a pod, in the gate. Each hands its own over with what it sends anyway and begins anew, and whoever takes
   them adds. So nothing here is a moment ("40 tabs are open"): of two gates each would keep an old one. Without the table of names: the tab
   pays for this file alone. */

import type { TABLE } from './metrics.ts'

export type Metric = keyof typeof TABLE
type Said<Labels> = {
  -readonly [At in keyof Labels]: Labels[At] extends readonly [string, infer Words]
    ? Words extends readonly (infer Word)[]
      ? Word
      : string
    : never
}
export type LabelsOf<Name extends Metric> = Said<(typeof TABLE)[Name]['labels']>
type OfKind<Kind> = { [Name in Metric]: (typeof TABLE)[Name]['kind'] extends Kind ? Name : never }[Metric]

/** Upper bounds of every histogram, in seconds: 0.5 and 1.5 are the goal from the commit to the screen of another person. */
export const BOUNDS = [0.1, 0.25, 0.5, 1, 1.5, 3, 10, 30, 60, 300]

/** `name label label` and its numbers: `[sum]`, `[sum, count]`, or the sum and how many fell under each bound and above the last. */
export type Sum = readonly [key: string, values: readonly number[]]

export interface Count {
  <Name extends OfKind<'count'>>(name: Name, by: number, ...labels: LabelsOf<Name>): void
}
export interface Observe {
  <Name extends OfKind<'time' | 'mean'>>(name: Name, value: number, ...labels: LabelsOf<Name>): void
}

export interface Sums {
  count: Count
  /** Seconds of a `time`, any value of a `mean`. */
  observe: Observe
  add: (sum: Sum) => void
  /** All there is; what comes later is counted from nothing. */
  take: () => Sum[]
}

const keyOf = (name: string, labels: readonly string[]): string => [name, ...labels].join(' ')

/** `isTime`: is it a histogram? `isOn`: does anybody take the sums? */
export function createSums(isTime: (name: string) => boolean, isOn = (): boolean => true): Sums {
  let sums = new Map<string, number[]>()
  function add([key, values]: Sum): void {
    if (!isOn()) return
    const known = sums.get(key)
    if (known) for (const [at, value] of values.entries()) known[at] = (known[at] ?? 0) + value
    else sums.set(key, [...values])
  }
  return {
    count: (name, by, ...labels) => {
      if (by > 0) add([keyOf(name, labels), [by]])
    },
    observe(name, value, ...labels) {
      const over = BOUNDS.findIndex((bound) => value <= bound)
      const at = over < 0 ? BOUNDS.length : over
      add([keyOf(name, labels), isTime(name) ? [value, ...Array.from({ length: at }, () => 0), 1] : [value, 1]])
    },
    add,
    take() {
      const taken = [...sums]
      sums = new Map()
      return taken
    },
  }
}

const SHORT = 1000

/** `fresh screen=1.52,0,0,0,1;marks read=4`: a header a tab sends once in nine minutes. */
export const textOf = (sums: readonly Sum[]): string =>
  sums
    .map(([key, values]) => `${key}=${values.map((value) => String(Math.round(value * SHORT) / SHORT)).join()}`)
    .join(';')

/** Whatever is in the text; the reader decides what of it to believe. */
export const sumsOf = (text: string): Sum[] =>
  text.split(';').flatMap((part): Sum[] => {
    const at = part.indexOf('=')
    return at > 0
      ? [
          [
            part.slice(0, at),
            part
              .slice(at + 1)
              .split(',')
              .map(Number),
          ],
        ]
      : []
  })
