/* WHAT IS READ AGAIN AFTER A MARK, AND WHEN. A thousand tabs hear one message at the same moment: read at once, they would hold the
   database for seconds, and a click would wait behind them. So each waits its own part of a time that grows with their number and with the
   price of the read. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { isOutage } from '../../errors/index.ts'
import { isLiveQuery, pauseOf } from './live.ts'

/* A change often comes as several messages in a row. */
const MERGE_MS = 300
const MERGE_MAX_MS = 2000
/* The person who has just acted looks at the result: only what comes together is merged. */
const MERGE_OWN_MS = 30
const ACTED_MS = 3000
/* All the tabs together keep about so many connections of the database busy. */
const CONNECTIONS = 3
/* A tab spends at most a twentieth of the time on one query, however often its table changes. */
const REST = 20
/* The server has not said it. */
const COST_MS = 25
/* A person who has just come back waits for the data; a crowd that has does not come in one moment. */
const BACK_MS = 5000
const BACK_SPREAD_MS = 2000

/** A message that does not say how many hear it. */
export const AUDIENCE = 100

/** Given from outside, so that an hour of sleep can be played in a test. The wall clock: the other one stands still while a laptop sleeps. */
export interface Clock {
  now: () => number
  random: () => number
}
export const CLOCK: Clock = { now: () => Date.now(), random: () => Math.random() }

/** How long each of `n` tabs may wait with a read that costs the server `cost` ms, and how long a query rests after a read. `whose`: the
 *  person of this tab has just acted, or has just come back. */
function waitOf(n: number, cost: number, whose?: 'acted' | 'back'): { spread: number; rest: number } {
  if (whose === 'acted') return { spread: 0, rest: 0 }
  const spread = (n * cost) / CONNECTIONS
  if (whose === 'back') return { spread: Math.min(spread, BACK_SPREAD_MS), rest: REST * cost }
  return { spread, rest: Math.max(REST * cost, spread) }
}

interface Waiting {
  openedAt: number
  closesAt: number
  delay: number
  dueAt: number
}

/* Opened in the future: the clock of the computer has been put back, and the moment drawn means nothing. */
const momentOf = ({ openedAt, dueAt }: Waiting, now: number): number => (openedAt > now ? now : dueAt)

interface Leaving {
  /** By a mark, not by the person. */
  isCaused: boolean
  /** What the read has cost the server, in ms: by the time of the tab a slow phone would wait as if the server were slow. */
  setCost: (ms: number) => void
}

export interface Rereads {
  /** The answers of these queries are out of date for everybody who has heard it, `n` tabs. `isLoss`: it is not known what has changed,
   *  so the screen is behind until they are read. */
  mark: (concerns: (query: Query) => boolean, n?: number, isLoss?: boolean) => void
  /** Something live on the screen is known to be old and has not been read since: an open connection does not prove that a page can read.
   *  A change that still waits for its turn does not count. */
  isBehind: () => boolean
  /** The page has got its first answer, or asks for nothing. */
  firstRead: () => Promise<void>
  /** The person looks at the page again. */
  back: () => void
  /** Old from now on, but not read before somebody shows them again. */
  expire: (concerns: (query: Query) => boolean) => void
  /** When the last read of the query left. */
  startedAt: (query: Query) => number | undefined
  /** The read whose request is being sent right now. */
  leaving: () => Leaving | undefined
  /** The connection is coming back: what it brings goes first, or the same would be read twice. */
  hold: (isHeld: boolean) => void
  /** Another person: what waits is not theirs. */
  clear: () => void
  stop: () => void
}

/* THE ONE PLACE where a query is read again. A read in flight has left before the mark: it is not cut off, or under frequent changes none
   would ever end, but repeated once (`createQueryClient` does that). */
function readAgain(client: QueryClient, due: ReadonlySet<Query>): void {
  void client.invalidateQueries({ predicate: (query) => due.has(query) }, { cancelRefetch: false })
}

/* The screen already shows what the server has not confirmed yet: an answer from before it would take that back. */
const isShownAhead = (client: QueryClient): boolean =>
  client.isMutating({ predicate: ({ options }) => options.onMutate !== undefined }) > 0

export function createRereads(client: QueryClient, { now, random }: Clock = CLOCK, changed = (): void => {}): Rereads {
  const cache = client.getQueryCache()
  const reads = new WeakMap<Query, { number: number; startedAt: number; endedAt: number; cost: number }>()
  const waiting = new Map<Query, Waiting>()
  const caused = new Set<Query>()
  /* On the screen, and what the server says now is not known: the number of the last read that had left by then. Only a later one tells. */
  const owed = new Map<Query, number>()
  let lastRead = 0
  let leaving: Leaving | undefined
  let isHeld = false
  let actedAt = Number.NEGATIVE_INFINITY
  let backAt = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined

  function pay(query: Query): void {
    if (owed.delete(query) && owed.size === 0) changed()
  }

  function owe(query: Query): void {
    if (!owed.has(query)) owed.set(query, lastRead)
  }

  const stopReads = cache.subscribe((event) => {
    if (event.type === 'removed') {
      waiting.delete(event.query)
      caused.delete(event.query)
    }
    if (event.type === 'removed' || (event.type === 'observerRemoved' && !event.query.isActive())) pay(event.query)
    if (event.type !== 'updated') return
    const { query, action } = event
    const at = now()
    const read = reads.get(query)
    if (action.type === 'fetch') {
      waiting.delete(query)
      /* On a connection that has died without a word a read hangs, for a minute in some browsers: whoever has asked for it, the screen is
         old until it is answered. */
      if (query.state.isInvalidated && query.isActive() && isLiveQuery(query)) {
        owe(query)
        changed()
      }
      lastRead += 1
      const started = { endedAt: Number.NEGATIVE_INFINITY, cost: COST_MS, ...read, number: lastRead, startedAt: at }
      reads.set(query, started)
      /* The library calls `queryFn` right after this event, and `$fetch` in it sends the request in the same task. */
      const own: Leaving = {
        isCaused: caused.delete(query),
        setCost(ms) {
          started.cost = ms
        },
      }
      leaving = own
      setTimeout(() => {
        if (leaving === own) leaving = undefined
      })
    } else if (action.type === 'success' && action.manual !== true && read) {
      read.endedAt = at
      const since = owed.get(query)
      if (since !== undefined && read.number > since) pay(query)
    } else if (action.type === 'error') {
      /* A refusal is an answer, and the page speaks of it itself. */
      if (!isOutage(action.error)) pay(query)
      else if (query.isActive() && isLiveQuery(query)) {
        owe(query)
        changed()
      }
    }
  })
  const stopWrites = client.getMutationCache().subscribe((event) => {
    if (event.type === 'updated' && ['pending', 'success', 'error'].includes(event.action.type)) {
      actedAt = now()
      arm()
    }
  })

  function plan(query: Query, at: number, n: number, part: number): void {
    const {
      startedAt = Number.NEGATIVE_INFINITY,
      endedAt = Number.NEGATIVE_INFINITY,
      cost = COST_MS,
    } = reads.get(query) ?? {}
    const isOwn = at - actedAt < ACTED_MS && startedAt < actedAt
    const isBack = at - backAt < BACK_MS
    const { spread, rest } = waitOf(n, cost, isOwn ? 'acted' : isBack ? 'back' : undefined)
    const known = waiting.get(query)
    const isOpen = known !== undefined && at < known.closesAt
    const openedAt = isOpen ? known.openedAt : at
    /* What a tab has missed comes in one task, and whoever has just come back looks at the former data meanwhile. */
    const merge = isOwn ? MERGE_OWN_MS : isBack ? 0 : MERGE_MS
    const closesAt = Math.min(at + merge, openedAt + MERGE_MAX_MS)
    const delay = isOpen ? Math.min(known.delay, part * spread) : part * spread
    const rested = isOwn || endedAt > at ? 0 : endedAt + Math.max(rest, pauseOf(query))
    const dueAt = Math.max(closesAt + delay, rested)
    /* The read that waits already will bring this change too. */
    if (known !== undefined && !isOpen && known.dueAt <= dueAt) return
    waiting.set(query, { openedAt, closesAt, delay, dueAt })
  }

  function readDue(): void {
    const at = now()
    const due = new Set<Query>()
    for (const [query, one] of waiting) {
      if (momentOf(one, at) > at) continue
      due.add(query)
      waiting.delete(query)
      if (!query.isActive()) continue
      caused.add(query)
      /* One that is on its way already has left too early. */
      if (query.state.fetchStatus !== 'idle') owe(query)
    }
    if (due.size > 0) readAgain(client, due)
    if (owed.size > 0) changed()
    arm()
  }

  function arm(): void {
    clearTimeout(timer)
    timer = undefined
    /* Nobody looks. The moments drawn stay as they are: what is overdue is read when the tab is shown. */
    if (waiting.size === 0 || document.visibilityState === 'hidden' || isHeld || isShownAhead(client)) return
    const at = now()
    const dueAt = Math.min(...Array.from(waiting.values(), (one) => momentOf(one, at)))
    timer = setTimeout(readDue, Math.max(0, dueAt - at))
  }

  document.addEventListener('visibilitychange', arm)

  function clear(): void {
    waiting.clear()
    caused.clear()
    owed.clear()
    arm()
  }

  return {
    mark(concerns, n = AUDIENCE, isLoss = false) {
      const concerned = new Set(cache.findAll({ predicate: concerns }))
      if (concerned.size === 0) return
      /* At once: a page opened before the read has to know that what the cache holds is old. */
      void client.invalidateQueries({ predicate: (query) => concerned.has(query), refetchType: 'none' })
      const at = now()
      const part = random()
      for (const query of concerned) {
        plan(query, at, n, part)
        if (isLoss && query.isActive()) owed.set(query, lastRead)
      }
      arm()
    },
    isBehind: () => owed.size > 0,
    firstRead: () =>
      new Promise((resolve) => {
        const isAnswered = (): boolean => {
          const queries = cache.getAll()
          return queries.length === 0 || queries.some(({ state }) => state.data !== undefined)
        }
        if (isAnswered()) resolve()
        const stopWaiting = cache.subscribe(() => {
          if (!isAnswered()) return
          stopWaiting()
          resolve()
        })
      }),
    back() {
      backAt = now()
      for (const one of waiting.values()) one.dueAt = Math.min(one.dueAt, backAt + random() * BACK_SPREAD_MS)
      arm()
    },
    expire(concerns) {
      void client.invalidateQueries({ predicate: concerns, refetchType: 'none' })
    },
    startedAt: (query) => reads.get(query)?.startedAt,
    leaving: () => leaving,
    hold(next) {
      isHeld = next
      arm()
    },
    clear,
    stop() {
      clear()
      stopReads()
      stopWrites()
      document.removeEventListener('visibilitychange', arm)
    },
  }
}
