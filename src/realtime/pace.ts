/* HOW OFTEN A QUERY MAY BE READ AGAIN. Only the pod knows who reads this very query and what it costs, so it tells each tab with the answer
   how long to rest before the next read. How many tabs listen to the table says nothing: of 1,500 that hear of a change 29 may look at the
   report, and by the larger number they would wait for minutes. */

/** Two reads of a query are never closer. */
export const REST_MS = 100
/** A query runs for a fifth of the time at most. */
const PRICES = 4
/** What an answer costs besides the query, in bytes and in the processor: 1,500 readers are answered once a second. */
const READER_MS = 0.67
/** A push is one message, and only its bytes are for each of them: 1,500 get three of them a second at most. */
const PUSHED_MS = 0.2
/** All the readers of a query together keep about so many connections busy. */
const CONNECTIONS = 3
/** A dearer query waits in a line of its own: a few reports would hold every connection of the marks, and each list behind them. */
export const DEAR_MS = 200

/* Remembered for one to two such spans. */
const SPAN_MS = 120_000
const KEYS_MAX = 5_000

interface Known {
  people: Set<string>
  price: number
}

let now = new Map<string, Known>()
let before = new Map<string, Known>()
let turnedAt = performance.now()

function knownOf(key: string): Known {
  const known = now.get(key)
  if (known && performance.now() - turnedAt < SPAN_MS) return known
  if (now.size >= KEYS_MAX || performance.now() - turnedAt >= SPAN_MS) {
    before = now
    now = new Map()
    turnedAt = performance.now()
  }
  const fresh = { people: new Set<string>(), price: Number.POSITIVE_INFINITY }
  now.set(key, fresh)
  return fresh
}

/** The run of the query has taken so long. Kept is the shortest one: a longer one has waited for a connection. */
export function notePrice(key: string, ms: number): void {
  const known = knownOf(key)
  known.price = Math.min(known.price, ms)
}

export function noteReader(key: string, person: string): void {
  knownOf(key).people.add(person)
}

/** `undefined`: it has not been run for some minutes. */
export function priceOf(key: string): number | undefined {
  const price = Math.min(now.get(key)?.price ?? Infinity, before.get(key)?.price ?? Infinity)
  return Number.isFinite(price) ? price : undefined
}

export const readersOf = (key: string): number =>
  Math.max(now.get(key)?.people.size ?? 0, before.get(key)?.people.size ?? 0)

export const isDear = (key: string): boolean => (priceOf(key) ?? 0) > DEAR_MS

/** How far apart the runs of one query start. */
export const gapOf = (key: string): number => Math.max(REST_MS, PRICES * (priceOf(key) ?? 0))

/** The same when each run is sent to all the readers. */
export const gapOfPushes = (key: string): number => Math.max(gapOf(key), PUSHED_MS * readersOf(key))

/** How long a tab rests after a read. `isShared`: one run answers all who wait; else each of them costs a run. */
export function restOf(key: string, isShared: boolean): number {
  const readers = readersOf(key)
  const each = isShared ? 0 : (readers * (priceOf(key) ?? 0)) / CONNECTIONS
  return Math.max(gapOf(key), READER_MS * readers, each)
}

/** For `server-timing`: the price is for a person with the tools of the browser open, `rest` for the tab (`client/rereads.ts`). */
export const timingOf = (key: string, isShared: boolean): string =>
  `run;dur=${(priceOf(key) ?? 0).toFixed(1)}, rest;dur=${restOf(key, isShared).toFixed(0)}`

/** The name of a query: its address, whatever the order of the parameters. */
export function keyOf({ pathname, searchParams }: URL): string {
  const sorted = new URLSearchParams(searchParams)
  sorted.sort()
  return `${pathname}?${sorted.toString()}`
}
