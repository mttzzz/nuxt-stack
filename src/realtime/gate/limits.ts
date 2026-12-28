/* HOW MUCH A PORTAL MAY: the work of Centrifugo is one for all portals, and so is the memory of its Valkey. */

/* What Centrifugo does for a call, in publications: one for each channel, and one for every 10 connections that hear it:
   a node hands out some 100,000 frames a second, and a message to everybody is mostly that. */
const RATE_PER_SECOND = 1000
const BURST = 5000
export const HEARD_PER_UNIT = 10

/* Of this process, and there are two of them. */
const KEPT_OF_PORTAL_MAX = 10 * 1024 * 1024
const KEPT_MAX = 40 * 1024 * 1024
/* `history_ttl` of `centrifugo.json`, and the time an idempotency key lives. */
const KEPT_MS = 300_000
/* `history_size` there. */
const HISTORY_SIZE = 100
/* Measured: a stream takes its first block of 4 KB as a whole. */
const STREAM_BYTES = 4500
const ENTRY_BYTES = 60
const KEY_BYTES = 150
const KEY_SLOT_MS = 10_000

export interface Kept {
  channel: string
  hasHistory: boolean
  hasKey: boolean
  payload: number
}

export function createLimits() {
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
    /** `false` when the bucket is empty. A big call passes and leaves a debt: refused for its size it would never pass. */
    take(bucket: string, units: number): boolean {
      const now = performance.now()
      const found = buckets.get(bucket) ?? { units: BURST, at: now }
      found.units = Math.min(BURST, found.units + ((now - found.at) / 1000) * RATE_PER_SECOND)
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
      if ((totals.get(portal) ?? 0) + grown > KEPT_OF_PORTAL_MAX || total + grown > KEPT_MAX) return false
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
