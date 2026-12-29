/* AN ANSWER THAT CHANGES BY THE CLOCK: «today», «overdue», «left». No row changes at midnight, so nobody tells, and the query itself says up to
   which moment its answer holds (`meta.until`). What is over is marked like what a message has named, and `./rereads.ts` does the rest. */

import { focusManager, type Query, type QueryClient } from '@tanstack/vue-query'

import { createLogger } from '../../sentry/runtime/client-logger.ts'
import { endOf } from './live.ts'
import type { Clock, Rereads } from './rereads.ts'

const logger = createLogger('realtime')

/* The clocks are compared to within a second: a read that comes too early gets the former answer. */
const PASSED_MS = 1000
/* At midnight every tab of the portal has the same moment. */
const AMONG_MS = 4000
/* An answer that was over when it was asked for. */
const AGAIN_MS = 60_000
/* A timer stands still while a computer sleeps, and the clock of the server becomes known later: the moment is looked at again. */
const TICK_MS = 60_000

const minuteOf = (at: number): number => Math.floor(at / 60_000)

/** `ahead`: how far the clock of the server is ahead of ours. Returns how to stop. */
export function watchUntil(
  client: QueryClient,
  reading: Pick<Rereads, 'mark' | 'startedAt'>,
  { now }: Clock,
  ahead: () => number | undefined,
): () => void {
  /* Asked once of each answer: `until` may count from now, «the next midnight». */
  const ends = new Map<Query, number>()
  let timer: ReturnType<typeof setTimeout> | undefined

  function ask(query: Query): void {
    ends.delete(query)
    try {
      const end = endOf(query)
      if (end !== undefined) ends.set(query, end)
    } catch (error) {
      logger.error('until: the function of the project has thrown', error)
    }
  }

  /** What is marked already waits for its read. */
  const awaited = (): { query: Query; dueAt: number }[] =>
    [...ends].flatMap(([query, end]) => {
      if (query.state.isInvalidated) return []
      const dueAt = end - (ahead() ?? 0) + PASSED_MS
      const leftAt = reading.startedAt(query) ?? Number.NEGATIVE_INFINITY
      return [{ query, dueAt: dueAt > leftAt ? dueAt : leftAt + AGAIN_MS }]
    })

  function arm(): void {
    clearTimeout(timer)
    const next = Math.min(...awaited().map(({ dueAt }) => dueAt))
    if (next === Number.POSITIVE_INFINITY) return
    timer = setTimeout(look, Math.min(TICK_MS, Math.max(0, next - now())), AMONG_MS)
  }

  function look(amongMs: number): void {
    const at = now()
    const over = new Set(awaited().flatMap(({ query, dueAt }) => (dueAt <= at ? [query] : [])))
    if (over.size > 0) reading.mark((query) => over.has(query), { amongMs })
    arm()
  }

  /* Answers from before. `until` that counts from now, «the next midnight», is asked later than the answer came: if a minute has begun in between,
     its moment may be over. */
  for (const query of client.getQueryCache().getAll()) {
    const { data, dataUpdatedAt } = query.state
    if (data === undefined) continue
    ask(query)
    const end = ends.get(query)
    if (end !== undefined && minuteOf(dataUpdatedAt) !== minuteOf(now())) ends.set(query, Math.min(end, dataUpdatedAt))
  }
  arm()

  const stopReads = client.getQueryCache().subscribe((event) => {
    const { query, type } = event
    if (type === 'removed') ends.delete(query)
    else if (type === 'updated' && event.action.type === 'success') {
      ask(query)
      arm()
    } else if (type === 'observerAdded' && query.state.data !== undefined) {
      if (!ends.has(query)) ask(query)
      /* Before the page decides whether to read. */
      look(0)
    }
  })
  /* A person has come back, and waits for nobody. */
  const stopReturns = focusManager.subscribe(() => look(0))

  return () => {
    clearTimeout(timer)
    stopReads()
    stopReturns()
  }
}
