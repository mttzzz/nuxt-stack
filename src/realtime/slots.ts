import type { H3Event } from 'nitro/h3'

import { count, everyDelivery, observe } from './stats.ts'

/* THE SECOND LOCK. The reads that marks have caused take a part of the pool, the rest of them wait here in the order they came: whatever a
   thousand tabs do at once, a click passes them. */

export interface Slots {
  /** Waits for a place; `false`: whoever asked has gone before the turn came. `since`: when the wait began, for the metrics. */
  take: (signal?: AbortSignal, since?: number) => Promise<boolean>
  release: () => void
}

/** `line`: its name in the metrics. */
export function createSlots(size: number, line?: 'usual' | 'dear'): Slots {
  let free = size
  let countedAt = performance.now()
  const waiting = new Set<() => void>()

  function countPlaces(): void {
    const now = performance.now()
    if (line) count('line_busy_seconds', ((size - free) * (now - countedAt)) / 1000, line)
    countedAt = now
  }
  if (line) {
    everyDelivery((seconds) => {
      countPlaces()
      count('line_place_seconds', size * seconds, line)
    })
  }

  return {
    async take(signal, since = performance.now()) {
      if (signal?.aborted === true) return false
      if (free > 0) {
        countPlaces()
        free -= 1
        if (line) observe('line_wait', (performance.now() - since) / 1000, line)
        return true
      }
      const { promise, resolve } = Promise.withResolvers<boolean>()
      const go = (): void => resolve(true)
      const leave = (): void => {
        if (waiting.delete(go)) resolve(false)
      }
      waiting.add(go)
      signal?.addEventListener('abort', leave, { once: true })
      try {
        const isTaken = await promise
        if (line && isTaken) observe('line_wait', (performance.now() - since) / 1000, line)
        return isTaken
      } finally {
        signal?.removeEventListener('abort', leave)
      }
    },
    release() {
      /* The place goes straight to the next one. */
      const [next] = waiting
      if (next === undefined) {
        countPlaces()
        free += 1
      } else {
        waiting.delete(next)
        next()
      }
    },
  }
}

/* A read asks the database once or a few times over; the pool of a pod has ten connections. */
const cheap = createSlots(3, 'usual')
const dear = createSlots(1, 'dear')

export const slotsOf = (isDear: boolean): Slots => (isDear ? dear : cheap)

const held = new WeakMap<H3Event, () => boolean>()

/** The place that a request holds, and how to give it back; may be called twice. `true`: it was still held. */
export function holdPlace(event: H3Event, { release }: Slots): () => boolean {
  const giveBack = (): boolean => {
    const isHeld = held.delete(event)
    if (isHeld) release()
    return isHeld
  }
  held.set(event, giveBack)
  return giveBack
}

/** For a live read: hundreds of requests wait for one run, and it is the run that takes a place. Three of them would hold all the places, and wait
 *  for a run that waits for one. */
export const givePlaceBack = (event: H3Event): void => {
  held.get(event)?.()
}
