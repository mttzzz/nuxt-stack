import type { H3Event } from 'nitro/h3'

/* THE SECOND LOCK. The reads that marks have caused take a part of the pool, the rest of them wait here in the order they came: whatever a
   thousand tabs do at once, a click passes them. */

export interface Slots {
  /** Waits for a place; `false`: whoever asked has gone before the turn came. */
  take: (signal?: AbortSignal) => Promise<boolean>
  release: () => void
}

export function createSlots(size: number): Slots {
  let free = size
  const waiting = new Set<() => void>()
  return {
    async take(signal) {
      if (signal?.aborted === true) return false
      if (free > 0) {
        free -= 1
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
        return await promise
      } finally {
        signal?.removeEventListener('abort', leave)
      }
    },
    release() {
      /* The place goes straight to the next one. */
      const [next] = waiting
      if (next === undefined) free += 1
      else {
        waiting.delete(next)
        next()
      }
    },
  }
}

/* A read asks the database once or a few times over; the pool of a pod has ten connections. */
const cheap = createSlots(3)
const dear = createSlots(1)

export const slotsOf = (isDear: boolean): Slots => (isDear ? dear : cheap)

const held = new WeakMap<H3Event, () => void>()

/** The place that a request holds, and how to give it back; may be called twice. */
export function holdPlace(event: H3Event, { release }: Slots): () => void {
  const giveBack = (): void => {
    if (held.delete(event)) release()
  }
  held.set(event, giveBack)
  return giveBack
}

/** For a live read: hundreds of requests wait for one run, and it is the run that takes a place. Three of them would hold all the places, and wait
 *  for a run that waits for one. */
export const givePlaceBack = (event: H3Event): void => held.get(event)?.()
