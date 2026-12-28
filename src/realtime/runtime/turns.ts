/* THE SECOND LOCK. Tabs spread their reading after a mark, and still a wrong number in a tab, or everybody coming back at once, must not
   slow a click: the reads caused by marks take a part of the pool, the rest of them wait here in the order they came. One whose tab has
   gone leaves the line. */

import { defineMiddleware } from 'nitro/h3'

import realtime from '#nuxt-stack/realtime/project'

import { REREAD_HEADER } from '../protocol.ts'

/* A read asks the database once or a few times over; the pool of a pod has ten connections. */
const AT_ONCE = 3
/* Nobody reads this answer. */
const GONE = 499

let running = 0
const waiting = new Set<() => void>()

/** `false`: the tab has gone before its turn came. */
function turn(signal: AbortSignal): Promise<boolean> | boolean {
  if (signal.aborted) return false
  if (running < AT_ONCE) {
    running += 1
    return true
  }
  return new Promise((resolve) => {
    const wait = new AbortController()
    const go = (): void => {
      wait.abort()
      resolve(true)
    }
    waiting.add(go)
    signal.addEventListener(
      'abort',
      () => {
        waiting.delete(go)
        resolve(false)
      },
      { once: true, signal: wait.signal },
    )
  })
}

/* The place goes straight to the next one: `running` stays as it is. */
function pass(): void {
  const [next] = waiting
  if (next === undefined) {
    running -= 1
    return
  }
  waiting.delete(next)
  next()
}

export default defineMiddleware(async (event, next) => {
  if (!event.req.headers.has(REREAD_HEADER)) return next()
  /* The change was told as soon as it was committed, by whichever pod: this one may still hold the old row. Before the line and not after it:
     whatever comes later sends a mark of its own. */
  await realtime.caughtUp()
  if (!(await turn(event.req.signal))) return new Response(null, { status: GONE })
  try {
    return await next()
  } finally {
    pass()
  }
})
