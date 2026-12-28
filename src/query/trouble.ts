/* A READ FAILURE THE PAGE SAYS NOTHING ABOUT. A query on screen failed and nobody read its error: the page renders an empty response as
   "there is nothing", and earlier data as fresh. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { type DirectRead, directReads } from '../errors/direct-reads.ts'
import { isSaid } from '../errors/said.ts'

/* Only clients from `createQueryClient`: any other one handles errors its own way and reports them itself. */
const judges = new WeakMap<QueryClient, (error: unknown) => boolean>()

/* When it was asked and how long a person has been waiting for the answer. The query itself starts the count, not the inspection: that would
   be a second late, and what was started on a page the user has left would go to the next one. Retries are the same wait. `ms` holds only
   on-screen time: we inspect once a second, and a longer step means the tab was asleep. */
const waits = new WeakMap<Query | DirectRead, { askedAt: number; seenAt: number; ms: number }>()
const MAX_STEP_MS = 2000

/** `isOutage`: the server or connection is at fault. A retry doesn't cure a refusal on the merits (403, 404),
 * and the wording for it is up to the page. */
export function judgeOutages(client: QueryClient, isOutage: (error: unknown) => boolean): void {
  judges.set(client, isOutage)
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'fetch') return
    waits.set(event.query, { askedAt: Date.now(), seenAt: Date.now(), ms: 0 })
  })
}

export interface ReadTrouble {
  /** Failed. */
  queries: readonly Query[]
  /** Silent, without having failed. */
  slow: readonly Query[]
  reads: readonly DirectRead[]
  slowReads: readonly DirectRead[]
  /** When inspected: if a response is newer, the failure is gone. */
  seenAt: number
  /** Since when the on-screen data has not been updated; absent means it never arrived at all. */
  staleSince?: number
  /** Another read on this page succeeded; an unimportant one (`ownFailure`: menu, counter) doesn't count. */
  isPartial: boolean
  /** There was no failure: the server is just taking long to respond. */
  isSlow: boolean
}

/* There has already been a failure, but the query is still retrying on its own: during a rollout the second
   response arrives a second later, and the strip would just flash. */
const REFUSED_MS = 3000
/* Silent, without having failed: the gateway would wait minutes for it, while the person is looking at an empty screen. */
const SLOW_MS = 10_000

/* The page has already reported this read's failure itself. A new attempt erases the failure along with the page's words, and when the
   attempts run out the words come back: in between, the strip would keep swapping them for its own, round and round. */
const ownWords = new WeakSet<Query>()

/* `meta` is read from the call site, not the key: the same read can be both a menu counter and the tab that
   displays it. `query.meta` keeps the mark of whoever came last. */
const isExpected = (query: Query): boolean =>
  query.observers.some(({ options: { enabled, meta } }) => {
    const isOn: unknown = typeof enabled === 'function' ? enabled(query) : enabled
    return isOn !== false && meta?.ownFailure !== true
  })

/* The cache has data, but the call site asked for fresh data and shows a placeholder until it arrives
   (`isFetchedAfterMount`). */
const isAwaited = ({ observers }: Query): boolean =>
  observers.some((one) => one.options.refetchOnMount === 'always' && !one.getCurrentResult().isFetchedAfterMount)

/* A response is awaited: the first one always, a later one only if the fetch has already failed. A long
   refresh of what is shown is not a problem. */
const isUnanswered = (query: Query): boolean => {
  const { status, fetchStatus, fetchFailureCount } = query.state
  if (fetchStatus === 'idle') return false
  return status === 'pending' || (status === 'success' && (fetchFailureCount > 0 || isAwaited(query)))
}

/** How long we have already waited for this query's response. `since`: when it was asked, if the query is not from vue-query. */
function waitedFor(read: Query | DirectRead, since?: number): number {
  const now = Date.now()
  const known = waits.get(read)
  const isKnown = known !== undefined && (since === undefined || since === known.askedAt)
  const { askedAt, seenAt, ms } = isKnown ? known : { askedAt: since ?? now, seenAt: since ?? now, ms: 0 }
  const waited = document.visibilityState === 'hidden' ? ms : ms + Math.min(now - seenAt, MAX_STEP_MS)
  waits.set(read, { askedAt, seenAt: now, ms: waited })
  return waited
}

/** No response for so long that the connection may be dead. */
export function isHung(query: Query): boolean {
  const askedAt = waits.get(query)?.askedAt
  return askedAt !== undefined && Date.now() - askedAt >= SLOW_MS
}

/** The screen has a read that is waiting for a response: it has to be looked at again. */
export const isWaiting = (client: QueryClient): boolean =>
  judges.has(client) &&
  (client
    .getQueryCache()
    .getAll()
    .some((query) => query.isActive() && isUnanswered(query) && isExpected(query)) ||
    [...directReads].some((read) => read.asking?.() !== undefined))

const isEnabled = (query: Query): boolean =>
  query.observers.some(
    ({ options: { enabled } }) => (typeof enabled === 'function' ? enabled(query) : enabled) !== false,
  )

/* Such a read comes back by its own clock: asked by the strip as well, it would only add to what a server that lies is sent. */
const isPolled = (query: Query): boolean =>
  query.observers.some(({ options: { refetchInterval: every } }) =>
    Boolean(typeof every === 'function' ? every(query) : every),
  )

/**
 * Reads on the screen that an outage has left without an answer, whoever has named it: the strip, the page in its own words or nobody
 * (`ownFailure`). They come back by themselves all the same. `before`: the previous answer; a read being tried anew stays in it.
 */
export function failedReads(client: QueryClient, before: ReadonlySet<Query | DirectRead>): Set<Query | DirectRead> {
  const isOutage = judges.get(client)
  if (isOutage === undefined) return new Set()
  const queries = client
    .getQueryCache()
    .getAll()
    .filter((query) => {
      if (!query.isActive() || !isEnabled(query) || isPolled(query)) return false
      const { status, error, fetchStatus } = query.state
      return status === 'error' ? isOutage(error) : before.has(query) && status === 'pending' && fetchStatus !== 'idle'
    })
  const reads = [...directReads].filter((read) => {
    const error = read.error()
    return error === undefined ? before.has(read) && read.asking?.() !== undefined : isOutage(error)
  })
  return new Set([...queries, ...reads])
}

/** `before`: what has already been said. */
export function readTrouble(client: QueryClient, before?: ReadTrouble): ReadTrouble | undefined {
  const isOutage = judges.get(client)
  if (isOutage === undefined) return undefined
  const isSilent = (error: unknown): boolean => !isSaid(error) && isOutage(error)
  const shown = client
    .getQueryCache()
    .getAll()
    .filter((query) => query.isActive())
  const slow: Query[] = []
  const queries = shown.filter((query) => {
    const { state } = query
    if (state.status === 'success') ownWords.delete(query)
    if (state.status === 'error' && isSaid(state.error)) ownWords.add(query)
    /* What was said is remembered until a response: a new attempt clears the query's error and starts waiting
       anew, and the strip would blink on every one. */
    const isStillAsked = before !== undefined && state.fetchStatus !== 'idle' && state.dataUpdatedAt <= before.seenAt
    if (isStillAsked && before.queries.includes(query)) return true
    if (!isUnanswered(query)) return state.status === 'error' && isExpected(query) && isSilent(state.error)
    const waited = waitedFor(query)
    if (!isExpected(query)) return false
    const isNamed = isStillAsked && before.slow.includes(query)
    if (state.fetchFailureCount > 0) {
      return (isNamed || waited >= REFUSED_MS) && !ownWords.has(query) && isSilent(state.fetchFailureReason)
    }
    if (isNamed || waited >= SLOW_MS) slow.push(query)
    return false
  })
  const slowReads: DirectRead[] = []
  const reads = [...directReads].filter((read) => {
    const error = read.error()
    if (error !== undefined) return isSilent(error)
    const asking = read.asking?.()
    if (asking === undefined) return false
    /* As above: what has been said stays until the answer, not until the next attempt. */
    if (before?.reads.includes(read)) return true
    const waited = waitedFor(read, asking.since)
    const isNamed = before?.slowReads.includes(read) === true
    if (asking.error !== undefined) return (isNamed || waited >= REFUSED_MS) && isSilent(asking.error)
    if (isNamed || waited >= SLOW_MS) slowReads.push(read)
    return false
  })
  const seenAt = Date.now()
  if (queries.length + reads.length === 0) {
    if (slow.length + slowReads.length === 0) return undefined
    return { queries, slow, reads, slowReads, seenAt, isPartial: false, isSlow: true }
  }
  const isPartial =
    shown.some((query) => isExpected(query) && query.state.data !== undefined) ||
    [...directReads].some((read) => read.hasData())
  /* The continuation of an infinite list did not arrive: what is shown is fresh, the next page is missing. */
  const isMissing =
    reads.some((read) => read.staleSince?.() === undefined) ||
    queries.some(({ state }) => state.data === undefined || state.fetchMeta?.fetchMore !== undefined)
  if (isMissing) return { queries, slow, reads, slowReads, seenAt, isPartial, isSlow: false }
  const loadedAt = [
    ...queries.map(({ state }) => state.dataUpdatedAt),
    ...reads.flatMap((read) => read.staleSince?.() ?? []),
  ]
  return { queries, slow, reads, slowReads, seenAt, isPartial, isSlow: false, staleSince: Math.min(...loadedAt) }
}
