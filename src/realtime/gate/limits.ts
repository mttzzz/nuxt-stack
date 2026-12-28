/* HOW MUCH A PORTAL MAY: the work of Centrifugo is one for all portals, and so is the memory of its Valkey. */

/* What Centrifugo does for a call, in publications: one for each channel, and one for every 10 connections that hear it:
   a node hands out some 100,000 frames a second, and a message to everybody is mostly that. */
const BURST_SECONDS = 5
export const HEARD_PER_UNIT = 10

/** Of all portals together, and of one process: there are two of them. */
export const KEPT_MIB_MAX = 40
const MIB = 1024 * 1024

export interface Limit {
  /** Units a second, and five times as many at once. */
  rate: number
  /** MiB in Valkey. */
  kept: number
}

const USUAL: Limit = { rate: 1000, kept: 10 }

/* `history_ttl` of `centrifugo.json`, and the time an idempotency key lives. */
const KEPT_MS = 300_000
/* `history_size` there. */
const HISTORY_SIZE = 100
/* Measured with `stream-node-max-bytes 1024` in Valkey, and held by a test: a stream takes its first block as a whole. */
const STREAM_BYTES = 1500
const ENTRY_BYTES = 60
const KEY_BYTES = 150
const KEY_SLOT_MS = 10_000

export interface Kept {
  channel: string
  hasHistory: boolean
  hasKey: boolean
  payload: number
}

export function createLimits(special: ReadonlyMap<string, Partial<Limit>> = new Map()) {
  const limitOf = (portal: string): Limit => ({ ...USUAL, ...special.get(portal) })
  const buckets = new Map<string, { units: number; at: number }>()
  /* A likeness of what lies in Valkey now, the first to expire first: a stream lives on with every message. */
  const kept = new Map<string, { portal: string; bytes: number; until: number }>()
  const totals = new Map<string, number>()
  let total = 0

  function add(portal: string, bytes: number): void {
    totals.set(portal, (totals.get(portal) ?? 0) + bytes)
    total += bytes
  }

  function forget(now: number): void {
    for (const [name, { portal, bytes, until }] of kept) {
      if (until > now) break
      kept.delete(name)
      add(portal, -bytes)
    }
  }

  return {
    /** `false` when the bucket is empty. A big call passes and leaves a debt: refused for its size it would never pass.
     *  Publications have a bucket of their own: a loop that publishes does not leave the people of its portal without passes. */
    take(portal: string, kind: 'publish' | 'people', units: number): boolean {
      const now = performance.now()
      const { rate } = limitOf(portal)
      const bucket = `${portal} ${kind}`
      const found = buckets.get(bucket) ?? { units: rate * BURST_SECONDS, at: now }
      found.units = Math.min(rate * BURST_SECONDS, found.units + ((now - found.at) / 1000) * rate)
      found.at = now
      buckets.set(bucket, found)
      if (found.units <= 0) return false
      found.units -= units
      return true
    },
    /** `false`, and nothing is noted, when Valkey would have to keep more than the portal or all of them may. */
    keep(portal: string, publications: readonly Kept[]): boolean {
      const now = Date.now()
      forget(now)
      const next = new Map<string, number>()
      const grow = (name: string, from: number, by: number, max = Infinity): void => {
        next.set(name, Math.min(max, (next.get(name) ?? kept.get(name)?.bytes ?? from) + by))
      }
      for (const { channel, hasHistory, hasKey, payload } of publications) {
        const entry = payload + ENTRY_BYTES
        if (hasHistory) grow(`${portal} ${channel}`, STREAM_BYTES, entry, STREAM_BYTES + entry * HISTORY_SIZE)
        if (hasKey) grow(`${portal} keys ${String(Math.floor(now / KEY_SLOT_MS))}`, 0, KEY_BYTES)
      }
      let grown = 0
      for (const [name, bytes] of next) grown += bytes - (kept.get(name)?.bytes ?? 0)
      if ((totals.get(portal) ?? 0) + grown > limitOf(portal).kept * MIB || total + grown > KEPT_MIB_MAX * MIB)
        return false
      add(portal, grown)
      for (const [name, bytes] of next) {
        /* To the end: the order of the map is the order of expiry. */
        kept.delete(name)
        kept.set(name, { portal, bytes, until: now + KEPT_MS })
      }
      return true
    },
    /** Bytes kept for every portal. */
    kept(): ReadonlyMap<string, number> {
      forget(Date.now())
      return totals
    },
  }
}
