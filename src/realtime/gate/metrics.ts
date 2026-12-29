/* Prometheus text without a library: what the gate sees itself, `realtime_gate_*`, and what the portals hand over, by the table in
   `../metrics.ts`. Of two gates each has its own part of every counter: they are summed, and only what both read from Centrifugo is one number
   twice, `max by (portal)`. */

import { type Entry, entryOf, OPEN, readSum } from '../metrics.ts'
import { BOUNDS } from '../sums.ts'

const CALL_BOUNDS = [0.0025, 0.01, 0.05, 0.25, 1]

/* A table, a topic or a route may be new every day, and every one costs lines for ninety days. A part of what a portal may have is for them,
   and above it a new one is counted as `other`; above the whole nothing new is shown at all. So an incident, whose words have not been said
   before, still finds room. */
const LINES_MAX = 300
const OPEN_PART = 0.5
/* Whoever scrapes writes nothing at all of a pod with more than 5,000. */
const ALL_LINES_MAX = 4800
const OTHER = 'other'
const WORD = /^[\w@/[\]:.*~-]{1,100}$/u
/* An address that was not declared but visited: `/claims/17`. */
const NUMBERED = /\/\d+(?:\/|$)|\d{4}|[\da-f]{8}-[\da-f]{4}/u

interface Shown extends Entry {
  /** The rest of the name: `_total`, `_seconds`. */
  bounds?: readonly number[]
}

const counter = (help: string, labels: Shown['labels'] = []): Shown => ({ kind: 'count', help, labels })

/* Kinds and reasons are words of the code of the gate. */
const OWN = {
  gate_published: counter('Publications written, one for each channel.', [
    ['kind', []],
    ['topic', OPEN],
  ]),
  gate_delivered: counter('The same by the connections that hear them: one written to 1,500 tabs is 1,500.', [
    ['kind', []],
    ['topic', OPEN],
  ]),
  gate_delivered_bytes: counter('Bytes of the delivered, as Centrifugo writes them to a socket.', [
    ['kind', []],
    ['topic', OPEN],
  ]),
  gate_lost: counter('Publications that Centrifugo has not confirmed at the first call; those with a key come again.'),
  gate_given_up: counter('Histories of streams given up for want of room, or as too long for one message.'),
  gate_refused: counter('Calls refused, by reason.', [['reason', []]]),
  gate_call_duration: {
    kind: 'time',
    help: 'Time of a call that was not refused.',
    labels: [['call', []]],
    bounds: CALL_BOUNDS,
  },
  gate_folded: counter(
    'Sums shown under `other` or left out: the portal has all the lines it may, or the name is not known here.',
  ),
} as const satisfies Record<string, Shown>

type Own = keyof typeof OWN
const shown: Readonly<Record<string, Shown | undefined>> = OWN
const ownOf = (name: string): Shown | undefined => (Object.hasOwn(shown, name) ? shown[name] : undefined)

interface Series {
  labels: string
  values: number[]
}
interface Portal {
  lines: number
  openLines: number
  /** By the name, then by the words of the labels. */
  series: Map<string, Map<string, Series>>
}

/* `realtime_fresh_seconds`, `realtime_log_bytes`, `realtime_reads_total`. */
const nameOf = (name: string, { kind }: Shown): string =>
  `realtime_${name}${kind === 'count' ? '_total' : kind === 'time' ? '_seconds' : ''}`

const linesOf = ({ kind, bounds = BOUNDS }: Shown): number =>
  kind === 'count' ? 1 : kind === 'mean' ? 2 : bounds.length + 3

export interface Gauge {
  name: string
  help: string
  values: Iterable<readonly [portal: string, value: number]>
}

export function createMetrics(portalCount = 1) {
  const linesMax = Math.min(LINES_MAX, Math.floor(ALL_LINES_MAX / portalCount))
  const portals = new Map<string, Portal>()

  function portalOf(portal: string): Portal {
    let found = portals.get(portal)
    if (found === undefined) portals.set(portal, (found = { lines: 0, openLines: 0, series: new Map() }))
    return found
  }

  /** `undefined`: there is no room for it. */
  function seriesOf(portal: string, name: string, entry: Shown, words: readonly string[]): Series | undefined {
    const own = portalOf(portal)
    let named = own.series.get(name)
    if (named === undefined) own.series.set(name, (named = new Map()))
    const key = words.join(' ')
    const known = named.get(key)
    if (known !== undefined) return known
    const lines = linesOf(entry)
    const at = entry.labels.findIndex(([, allowed]) => allowed === OPEN)
    const isNamed = at >= 0 && words[at] !== OTHER
    if (isNamed && own.openLines + lines > linesMax * OPEN_PART) {
      count('gate_folded', 1, portal)
      return seriesOf(portal, name, entry, words.with(at, OTHER))
    }
    if (own.lines + lines > linesMax && name !== 'gate_folded') {
      count('gate_folded', 1, portal)
      return undefined
    }
    own.lines += lines
    if (isNamed) own.openLines += lines
    const labels = entry.labels.map(([label], index) => `,${label}="${words[index]!}"`).join('')
    const made: Series = { labels: `portal="${portal}"${labels}`, values: [] }
    named.set(key, made)
    return made
  }

  function add(portal: string, name: string, entry: Shown, words: readonly string[], values: readonly number[]): void {
    const checked = entry.labels.some(([, known]) => known === OPEN)
      ? words.map((word, at) =>
          entry.labels[at]?.[1] === OPEN && (!WORD.test(word) || NUMBERED.test(word)) ? OTHER : word,
        )
      : words
    const series = seriesOf(portal, name, entry, checked)
    if (series === undefined) return
    for (const [at, value] of values.entries()) series.values[at] = (series.values[at] ?? 0) + value
  }

  /** Words in the order of the labels. */
  function count(name: Own, by: number, portal: string, ...words: string[]): void {
    if (by > 0) add(portal, name, OWN[name], words, [by])
  }

  return {
    count,
    took(portal: string, call: string, seconds: number): void {
      const over = CALL_BOUNDS.findIndex((bound) => seconds <= bound)
      const at = over < 0 ? CALL_BOUNDS.length : over
      add(
        portal,
        'gate_call_duration',
        OWN.gate_call_duration,
        [call],
        [seconds, ...Array.from({ length: at }, () => 0), 1],
      )
    },
    /** What a pod has handed over; what is not in the table is left out, and the rest is taken. */
    take(portal: string, sums: readonly unknown[]): void {
      for (const sum of sums) {
        const { name = '', entry, labels, values } = readSum(sum) ?? {}
        if (entry && labels && values) add(portal, name, entry, labels, values)
        else count('gate_folded', 1, portal)
      }
    },
    text(gauges: readonly Gauge[], isUp: boolean): string {
      const lines = [
        '# HELP realtime_gate_centrifugo_up Centrifugo carries out the calls.',
        '# TYPE realtime_gate_centrifugo_up gauge',
        `realtime_gate_centrifugo_up ${isUp ? '1' : '0'}`,
      ]
      const all: Gauge[] = [
        ...gauges,
        {
          name: 'gate_series',
          help: 'Lines of the portal here.',
          values: Array.from(portals, ([portal, own]) => [portal, own.lines]),
        },
      ]
      for (const { name, help, values } of all) {
        lines.push(`# HELP realtime_${name} ${help}`, `# TYPE realtime_${name} gauge`)
        for (const [portal, value] of values) lines.push(`realtime_${name}{portal="${portal}"} ${String(value)}`)
      }
      const names = new Set([...portals.values()].flatMap(({ series }) => [...series.keys()]))
      for (const name of names) {
        const entry: Shown = ownOf(name) ?? entryOf(name)!
        const { kind, bounds = BOUNDS } = entry
        const full = nameOf(name, entry)
        const type = kind === 'count' ? 'counter' : kind === 'time' ? 'histogram' : 'summary'
        lines.push(`# HELP ${full} ${entry.help}`, `# TYPE ${full} ${type}`)
        for (const { series } of portals.values()) {
          for (const { labels, values } of series.get(name)?.values() ?? []) {
            const [sum = 0, ...counts] = values
            if (kind === 'count') {
              lines.push(`${full}{${labels}} ${String(sum)}`)
              continue
            }
            let total = 0
            if (kind === 'time') {
              for (const [at, bound] of [...bounds, '+Inf'].entries()) {
                total += counts[at] ?? 0
                lines.push(`${full}_bucket{${labels},le="${String(bound)}"} ${String(total)}`)
              }
            } else total = counts[0] ?? 0
            lines.push(`${full}_sum{${labels}} ${String(sum)}`, `${full}_count{${labels}} ${String(total)}`)
          }
        }
      }
      return `${lines.join('\n')}\n`
    },
  }
}

const MINUTE = 60

/** The most in one second of the last minute: a storm is over before the next scrape. */
export function createPeaks(clock: () => number = () => performance.now()) {
  const portals = new Map<string, { sums: Float64Array; at: number }>()

  /* Seconds nobody has counted in are empty. */
  function secondOf(portal: string): { sums: Float64Array; at: number } {
    const now = Math.floor(clock() / 1000)
    let own = portals.get(portal)
    if (own === undefined) portals.set(portal, (own = { sums: new Float64Array(MINUTE), at: now }))
    for (let at = Math.max(own.at + 1, now - MINUTE + 1); at <= now; at += 1) own.sums[at % MINUTE] = 0
    own.at = now
    return own
  }

  return {
    add(portal: string, by: number): void {
      const { sums, at } = secondOf(portal)
      sums[at % MINUTE]! += by
    },
    all: (): [portal: string, value: number][] =>
      Array.from(portals.keys(), (portal) => [portal, Math.max(...secondOf(portal).sums)]),
  }
}
