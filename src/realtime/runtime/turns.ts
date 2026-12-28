/* THE SECOND LOCK. Tabs spread their reading after a mark, and still a wrong number in a tab, or everybody coming back at once, must not
   slow a click: the reads caused by marks take a part of the pool, the rest of them wait here in the order they came. One whose tab has
   gone leaves the line.

   And here it is seen what live messages cost the portal: every such read, by its route. */

import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'

import { defineMiddleware } from 'nitro/h3'

import { isFields } from '../../errors/fields.ts'
import { REREAD_HEADER } from '../protocol.ts'
import { count, everyDelivery, observe } from '../stats.ts'
import type { LabelsOf } from '../sums.ts'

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

/* What the statements of a read take, as postgres.js tells of them: https://github.com/porsager/postgres#tracing. */
const asking = new AsyncLocalStorage<{ databaseMs: number }>()
const asked = new WeakMap<object, { read: { databaseMs: number }; at: number }>()
subscribe('tracing:postgres:query:start', (query) => {
  const read = asking.getStore()
  if (read && isFields(query)) asked.set(query, { read, at: performance.now() })
})
subscribe('tracing:postgres:query:asyncEnd', (query) => {
  const own = isFields(query) ? asked.get(query) : undefined
  if (own) own.read.databaseMs += performance.now() - own.at
})

everyDelivery((seconds) => {
  count('line_place_seconds', AT_ONCE * seconds)
})

declare module 'h3' {
  interface H3EventContext {
    /** How a read caused by a message was answered, when not by a whole answer of its own: for the metrics alone. */
    realtimeAnswer?: LabelsOf<'answers'>[0]
  }
}

export default defineMiddleware(async (event, next) => {
  const brought = event.req.headers.get(REREAD_HEADER)
  if (brought === null) return next()
  const cameAt = performance.now()
  if (!(await turn(event.req.signal))) {
    count('answers', 1, 'gone')
    return new Response(null, { status: GONE })
  }
  const startedAt = performance.now()
  observe('line_wait', (startedAt - cameAt) / 1000)
  const read = { databaseMs: 0 }
  try {
    return await asking.run(read, async () => next())
  } finally {
    pass()
    const seconds = (performance.now() - startedAt) / 1000
    /* As it is declared, `/api/claims/:id`. */
    const route = event.context.matchedRoute?.route ?? 'other'
    count('reads', 1, route, brought === 'new' || brought === 'same' ? brought : 'unknown')
    count('read_seconds', seconds, route)
    count('read_database_seconds', read.databaseMs / 1000, route)
    count('line_busy_seconds', seconds)
    count('answers', 1, event.res.status === 304 ? 'unchanged' : (event.context.realtimeAnswer ?? 'whole'))
  }
})
