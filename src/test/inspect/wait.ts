import { setTimeout as delay } from 'node:timers/promises'

/** Changed only by the package's tests: this module is not accessible to a project. */
export const limits = {
  /** Step: even the read failures of a page that makes a dozen requests take no longer than this. */
  stepMs: 180_000,
  /** The whole walk: a page takes about a minute of window time, the margin is for a busy machine.
   * Addresses and the self-test get as much as an empty walk does. */
  walkMs: (pages: number): number => 600_000 + pages * 60_000,
  /** A window that does not close by itself goes away with the browser. */
  closeMs: 8_000,
  /** What comes after the pages gets at least this much, even when they have used up the whole walk. */
  restMs: 60_000,
}

/** A deadline for someone else's work: not done in time means an error, `name` in it says whose. The work itself is not cancelled. */
export async function within<T>(ms: number, work: Promise<T>, name?: string): Promise<T> {
  const timer = new AbortController()
  const expired = delay(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error(`${name === undefined ? '' : `${name}: `}не кончилось за ${ms / 1000} с`)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    timer.abort()
  }
}

/** The time of a piece of work that takes turns with others: what it waits for a turn is not its own, the whole walk's it is. */
export interface Allowance {
  /** Aborted when the time is up. That cancels nothing: the work looks here before it asks for a turn or touches anything. */
  signal: AbortSignal
  /** Waits for a turn: the own time stands still meanwhile. */
  turn: <T>(wait: PromiseLike<T>) => Promise<T>
}

/** No deadline at all. */
export const ENDLESS: Allowance = { signal: new AbortController().signal, turn: async (wait) => wait }

/** `ms` of its own, and no longer than till `deadline`. */
export function allowance(
  ms: number,
  deadline: number,
): Allowance & {
  /** `work`, or why its time is up, whichever comes first. */
  within: <T>(work: Promise<T>) => Promise<T>
} {
  const stop = new AbortController()
  const over = Promise.withResolvers<never>()
  /* Nobody may be waiting at that moment. */
  over.promise.catch(() => {})
  function expire(why: string): void {
    const error = new Error(why)
    over.reject(error)
    stop.abort(error)
  }
  let left = ms
  let since = 0
  let isWaiting = false
  let own: NodeJS.Timeout
  function count(): void {
    since = Date.now()
    own = setTimeout(expire, left, `не кончилось за ${ms / 1000} с`)
  }
  const whole = setTimeout(
    () => expire(isWaiting ? 'очередь на строки стенда так и не подошла до конца срока обхода' : 'срок обхода вышел'),
    deadline - Date.now(),
  )
  count()
  return {
    signal: stop.signal,
    async turn(wait) {
      clearTimeout(own)
      left -= Date.now() - since
      isWaiting = true
      try {
        return await Promise.race([wait, over.promise])
      } finally {
        isWaiting = false
        if (!stop.signal.aborted) count()
      }
    },
    async within(work) {
      try {
        return await Promise.race([work, over.promise])
      } finally {
        clearTimeout(own)
        clearTimeout(whole)
      }
    },
  }
}

/** Waits for a state, not for a time; `false` if it never came. */
export async function until(isTrue: () => boolean | Promise<boolean>, limitMs: number): Promise<boolean> {
  const deadline = Date.now() + limitMs
  while (Date.now() < deadline) {
    if (await isTrue()) return true
    await delay(50)
  }
  return isTrue()
}
