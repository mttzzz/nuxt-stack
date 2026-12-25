import { setTimeout as delay } from 'node:timers/promises'

import { EXPIRED, withDeadline } from './deadline.ts'

/* HTTP REQUESTS IN FLIGHT: shutdown waits for them before closing the pools.

   There are two counters because each one alone lies. Bun forgets a request as soon as the client drops the
   connection, while the handler is still writing to the database. And the handler finishes before the response
   body has gone out: Bun's counter holds the request until the last byte. Neither counts an open socket.
   `entry.ts` fills the counters; it is absent in dev and in tests, and there is nothing to wait for. */

const POLL_INTERVAL_MS = 50

let handling = 0
let unsentResponses = (): number => 0

let backgroundWork = (): Promise<unknown> => Promise.resolve()

/** Runs the handler; the request is in flight until the handler finishes, with a response or an error. */
export async function trackRequest(handle: () => Response | Promise<Response>): Promise<Response> {
  handling += 1
  try {
    return await handle()
  } finally {
    handling -= 1
  }
}

/** Plugs in a counter of requests whose response the server has not yet sent in full. */
export function countUnsentResponses(count: () => number): void {
  unsentResponses = count
}

/** Plugs in the wait for work that handlers left running after the response: `event.waitUntil`. */
export function trackBackgroundWork(wait: () => Promise<unknown>): void {
  backgroundWork = wait
}

/** Waits for post-response work, but no longer than `timeoutMs`. `false` means it did not finish in time.
 *  Called once, when no requests remain. */
export async function waitForBackgroundWork(timeoutMs: number): Promise<boolean> {
  return (await withDeadline(backgroundWork(), Math.max(timeoutMs, 0))) !== EXPIRED
}

/** Waits until no requests are in flight, but no longer than `timeoutMs`. Returns how many remain. */
export async function waitForIdleRequests(timeoutMs: number): Promise<number> {
  const deadline = performance.now() + timeoutMs
  const poll = async (): Promise<number> => {
    const active = Math.max(handling, unsentResponses())
    if (active === 0 || performance.now() >= deadline) return active
    await delay(POLL_INTERVAL_MS)
    return poll()
  }
  return poll()
}
