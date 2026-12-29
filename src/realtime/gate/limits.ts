/* HOW MUCH A PORTAL MAY: the work of Centrifugo is one for all portals, and so is the memory of its Valkey. */

import type { Position } from '../protocol.ts'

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
const KEY_BYTES = 200
const KEY_SLOT_MS = 10_000

/* THE HISTORIES OF STREAMS have a share apart: an answer that is long never takes the room of a mark. What does not fit is not refused, a
   frame that is missing is a hole in the answer of everybody who watches: a history is given up instead, and only a tab that comes back
   from a break has to notice. */
/* `history_ttl` and `history_size` of `stream`. */
const FRAMES_KEPT_MS = 600_000
const FRAMES = 500
/* A tab that comes back gets all of it in one message: the queue of a connection (`queue_max_size`) holds what two gates have let in. */
const HISTORY_MAX = MIB
/* Valkey gives a frame of over 1 KB a block of its own, of the next size it has. */
const BLOCK = 1.25
/* Of a share, for the keys of frames that have no number: they cannot be given up. */
const KEYS_PART = 0.5
/* A frame is a call by itself, and a hundred answers at once are a thousand of them a second. */
const FRAMES_RATE = 2

/* More circles than this in one call are a bulk. It leaves a part of the memory to the small changes: when the memory is full a bulk goes to
   everybody, whom it mostly concerns anyway, but a change of one row told to everybody is a thousand reads for nothing. */
const BULK = 50
const BULK_SHARE = 0.8

/* A call that was lost comes again within seconds. */
const PAID_MS = 60_000

interface Paid {
  isWritten: boolean
}

export interface Kept {
  channel: string
  hasHistory: boolean
  hasKey: boolean
  payload: number
}

interface History {
  epoch: string
  /** Of the last frame. */
  offset: number
  frames: number[]
  bytes: number
  until: number
}
interface Streams {
  /** The one that has been silent longest is the first. */
  histories: Map<string, History>
  /** Bytes by the slot of time. */
  keys: Map<number, number>
}

const bytesOfKeys = ({ keys }: Streams): number => keys.values().reduce((sum, bytes) => sum + bytes, 0)
const bytesOf = (own: Streams): number =>
  own.histories.values().reduce((sum, { bytes }) => sum + bytes, 0) + bytesOfKeys(own)

function forgetFrames({ histories, keys }: Streams, now: number): void {
  for (const [channel, { until }] of histories) {
    if (until > now) break
    histories.delete(channel)
  }
  for (const slot of keys.keys()) {
    if ((slot + 1) * KEY_SLOT_MS + KEPT_MS > now) break
    keys.delete(slot)
  }
}

export function createLimits(
  special: ReadonlyMap<string, Partial<Limit>> = new Map(),
  /** MiB of those that have streams. */
  shares: ReadonlyMap<string, number> = new Map(),
) {
  const streams = new Map(
    Array.from(shares.keys(), (portal): [string, Streams] => [portal, { histories: new Map(), keys: new Map() }]),
  )
  const limitOf = (portal: string): Limit => ({ ...USUAL, ...special.get(portal) })
  const buckets = new Map<string, { units: number; at: number }>()
  /* A likeness of what lies in Valkey now, the first to expire first: a stream lives on with every message. */
  const kept = new Map<string, { portal: string; bytes: number; until: number }>()
  const totals = new Map<string, number>()
  let total = 0
  let paid = { now: new Map<string, Paid>(), before: new Map<string, Paid>(), since: performance.now() }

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
     *  Publications have a bucket of their own: a loop that publishes does not leave the people of its portal without passes. And `all`
     *  has one: a mark to everybody stands for all that was refused. Frames of streams have one: they go on for as long as a model speaks. */
    take(portal: string, kind: 'publish' | 'all' | 'people' | 'stream', units: number): boolean {
      const now = performance.now()
      const rate = limitOf(portal).rate * (kind === 'stream' ? FRAMES_RATE : 1)
      const bucket = `${portal} ${kind}`
      const found = buckets.get(bucket) ?? { units: rate * BURST_SECONDS, at: now }
      found.units = Math.min(rate * BURST_SECONDS, found.units + ((now - found.at) / 1000) * rate)
      found.at = now
      buckets.set(bucket, found)
      if (found.units <= 0) return false
      found.units -= units
      return true
    },
    /** Has this message been paid for a minute ago: a call that was lost on the way comes again. */
    isPaid(name: string): boolean {
      const now = performance.now()
      if (now - paid.since > PAID_MS) {
        paid = { now: new Map(), before: now - paid.since > 2 * PAID_MS ? new Map() : paid.now, since: now }
      }
      return paid.now.has(name) || paid.before.has(name)
    },
    pay(name: string): void {
      if (!paid.before.has(name) && !paid.now.has(name)) paid.now.set(name, { isWritten: false })
    },
    /** For the metrics, once Centrifugo has confirmed a paid message: a repeat by its key is not a second publication. */
    isFirstWritten(name: string): boolean {
      const found = paid.now.get(name) ?? paid.before.get(name)
      if (found?.isWritten) return false
      if (found) found.isWritten = true
      return true
    },
    /** `false`, and nothing is noted, when Valkey would have to keep more than the portal or all of them may. Of a call to everybody only
     *  noted: one circle a portal, a hundred messages. */
    keep(portal: string, publications: readonly Kept[], isToAll = false): boolean {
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
      const share = publications.length > BULK ? BULK_SHARE : 1
      const isOver =
        (totals.get(portal) ?? 0) + grown > limitOf(portal).kept * MIB * share ||
        total + grown > KEPT_MIB_MAX * MIB * share
      if (isOver && !isToAll) return false
      add(portal, grown)
      for (const [name, bytes] of next) {
        /* To the end: the order of the map is the order of expiry. */
        kept.delete(name)
        kept.set(name, { portal, bytes, until: now + KEPT_MS })
      }
      return true
    },
    /** Notes a frame that stands at `position` now. `undefined`: it did already, this was a repeat. Else the streams whose histories have to
     *  go: this one, when it is too long for one message, and for want of room those that have been silent longest. */
    keepFrame(
      portal: string,
      channel: string,
      { offset, epoch }: Position,
      { payload, hasKey }: Pick<Kept, 'payload' | 'hasKey'>,
    ): string[] | undefined {
      const own = streams.get(portal)
      if (own === undefined) return []
      const now = Date.now()
      forgetFrames(own, now)
      const { histories, keys } = own
      const slot = Math.floor(now / KEY_SLOT_MS)
      const known = histories.get(channel)
      if (known?.epoch === epoch && offset <= known.offset) return undefined
      const history = known?.epoch === epoch ? known : { epoch, offset, frames: [], bytes: 0, until: 0 }
      const bytes = payload * BLOCK + ENTRY_BYTES
      if (history.frames.length === 0) history.bytes = STREAM_BYTES
      history.offset = offset
      history.bytes += bytes
      history.frames.push(bytes)
      if (history.frames.length > FRAMES) history.bytes -= history.frames.shift()!
      history.until = now + FRAMES_KEPT_MS
      histories.delete(channel)
      histories.set(channel, history)
      if (hasKey) keys.set(slot, (keys.get(slot) ?? 0) + KEY_BYTES)

      const given: string[] = []
      const give = (name: string, one: History): void => {
        given.push(name)
        one.frames = []
        one.bytes = 0
      }
      if (history.bytes > HISTORY_MAX) give(channel, history)
      for (const [name, one] of histories) {
        if (bytesOf(own) <= shares.get(portal)! * MIB) break
        if (one.bytes > 0) give(name, one)
      }
      return given
    },
    /** For frames without a number. */
    hasRoomForKeys(portal: string): boolean {
      const own = streams.get(portal)!
      forgetFrames(own, Date.now())
      return bytesOfKeys(own) < shares.get(portal)! * MIB * KEYS_PART
    },
    /** The same of the histories of streams. */
    keptFrames(): [portal: string, bytes: number][] {
      return Array.from(streams, ([portal, own]) => {
        forgetFrames(own, Date.now())
        return [portal, bytesOf(own)]
      })
    },
    /** Bytes kept for every portal. */
    kept(): ReadonlyMap<string, number> {
      forget(Date.now())
      return totals
    },
  }
}
