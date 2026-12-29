/* WHAT IS READ AGAIN AFTER A MARK, AND WHEN. At once after a quiet time; under a stream of changes as often as the pod allows, which says with
   each answer how long to rest (`../pace.ts`): it knows who reads the same and what it costs, a tab knows neither. */

import { CancelledError, type Query, type QueryClient, type QueryFunction } from '@tanstack/vue-query'

import { describeFailure, isOutage } from '../../errors/index.ts'
import type { LabelsOf } from '../sums.ts'
import { isLiveQuery, isSeenHidden, pauseOf } from './live.ts'
import { sums } from './sums.ts'

/* What comes together is one read. */
const MERGE_MS = 30
/* The person who has just acted, or has just come back, looks at the result: their next read does not rest. */
const ACTED_MS = 3000
const BACK_MS = 5000
/* The pod has not said it: the handler does without the wrappers of the package. */
const REST_MS = 500
/* The library has tried again and again already. */
const OUTAGE_MS = 30_000
/* The clock has been changed, or the computer slept. */
const SHOWN_MAX_MS = 10 * 60_000

/** Given from outside, so that an hour of sleep can be played in a test. The wall clock: the other one stands still while a laptop sleeps. */
export interface Clock {
  now: () => number
}
export const CLOCK: Clock = { now: () => Date.now() }

interface Waiting {
  askedAt: number
  dueAt: number
}

/* Asked in the future: the clock of the computer has been put back, and the moment means nothing. */
const momentOf = ({ askedAt, dueAt }: Waiting, now: number): number => (askedAt > now ? now : dueAt)

export interface Leaving {
  query: Query
  /** By a mark, not by the person. */
  isCaused: boolean
  /** How long the pod asks the tab to rest before it reads the same again, ms. Of the pages of a list the longest one counts. */
  setRest: (ms: number) => void
}

/** What a query answers with that stands for a list of `/tables`, when the list could not be read. For the library it is no error: the strip and
 *  whoever counts the failures hear of it from the list itself. */
export class Unread {
  readonly error: unknown
  /** The rows on the screen are whole, and old. */
  readonly hasRows: boolean
  constructor(error: unknown, hasRows: boolean) {
    this.error = error
    this.hasRows = hasRows
  }
}
const hasData = ({ state: { data } }: Query): boolean => (data instanceof Unread ? data.hasRows : data !== undefined)

interface Read {
  number: number
  startedAt: number
  endedAt: number
  rest: number
  /** What the tab has is known to be old, and this read has not renewed it yet. A page without data has nothing old, and shows its failure. */
  isOwing: boolean
  /** Only one more page of an endless list: it says nothing of those the tab has. */
  isPart: boolean
}

export interface Rereads {
  /** The answers of these queries are out of date. `isLoss`: it is not known what has changed, so the screen is behind until they are read.
   *  `isAtOnce`: no query rests, however dear. `age`: how many ms ago the change was committed. `isPushed`, asked once of each: the server
   *  itself will send what has changed of this one (`./pushes.ts`). `amongMs`: many tabs mark it at one moment, and read within so long.
   *  Answers with what came of it. */
  mark: (
    concerns: (query: Query) => boolean,
    change?: {
      isLoss?: boolean
      isAtOnce?: boolean
      age?: number | undefined
      isPushed?: (query: Query) => boolean
      amongMs?: number
    },
  ) => Exclude<LabelsOf<'marks'>[0], 'applied'>
  /** The answer has come without being asked for: `queryFn` gets it at once, and no request leaves. */
  show: (query: Query) => void
  /** Something live on the screen is known to be old and has not been read since: an open connection does not prove that a page can read.
   *  A change that still waits for its turn does not count. */
  isBehind: () => boolean
  /** The page has got its first answer, or asks for nothing. */
  firstRead: () => Promise<void>
  /** Ends with the reads that are under way now, whatever becomes of them; `undefined`: nothing is being read. */
  underWay: () => Promise<unknown> | undefined
  /** The person looks at the page again. */
  back: () => void
  /** Old from now on, but not read before somebody shows them again. */
  expire: (concerns: (query: Query) => boolean) => void
  /** When the last read of the query left. */
  startedAt: (query: Query) => number | undefined
  /** The read whose request is being sent right now. */
  leaving: () => Leaving | undefined
  /** One more request of the read under way leaves in this task: a list asks for its rows in portions. `isAsked`: for the person, who has chosen
   *  another filter meanwhile and does not wait in the line of the marks. */
  goesOn: (query: Query, isAsked: boolean) => void
  /** The connection is coming back: what it brings goes first, or the same would be read twice. */
  hold: (isHeld: boolean) => void
  /** Another person: what waits is not theirs. */
  clear: () => void
  stop: () => void
}

/* THE ONE PLACE where a query is read again. */
function readAgain(client: QueryClient, due: ReadonlySet<Query>): void {
  void client.invalidateQueries({ predicate: (query) => due.has(query) }, { cancelRefetch: false })
}

/* The screen already shows what the server has not confirmed yet: an answer from before it would take that back. */
export const isShownAhead = (client: QueryClient): boolean =>
  client.isMutating({ predicate: ({ options }) => options.onMutate !== undefined }) > 0

const isWatched = (): boolean => document.visibilityState !== 'hidden'

const isLookedAt = (query: Query): boolean => isWatched() || (query.isActive() && isSeenHidden(query))

export function createRereads(client: QueryClient, { now }: Clock = CLOCK, changed = (): void => {}): Rereads {
  const cache = client.getQueryCache()
  let reads = new WeakMap<Query, Read>()
  const waiting = new Map<Query, Waiting>()
  /* To be read once more when the read under way has ended: marked meanwhile, or it does not bring what was marked. */
  const overtaken = new Set<Query>()
  const urgent = new Set<Query>()
  const caused = new Set<Query>()
  /** Of a `queryFn` that tells whose request is leaving, the one of the project. */
  const followed = new WeakMap<QueryFunction, QueryFunction>()
  /** What has been said of the last read, for its further requests. */
  const leavings = new WeakMap<Query, Leaving>()
  /* On the screen, and what the server says now is not known: the number of the last read that had left by then. Only a later one tells. */
  const owed = new Map<Query, number>()
  /* What a person looks at and is known to be old, for the metrics: when it was heard, the last read that had left by then, and how old the
     change was. Of the changes one read will bring the first one counts. */
  const old = new Map<Query, { heardAt: number; read: number; age: number | undefined }[]>()
  let oldSince = 0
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

  function grow(query: Query, at: number, age: number | undefined): void {
    if (!isWatched() || !query.isActive()) return
    if (old.size === 0) oldSince = at
    const own = old.get(query) ?? []
    old.set(query, own)
    const { number = 0 } = reads.get(query) ?? {}
    if (own.at(-1)?.read !== number) own.push({ heardAt: at, read: number, age })
  }

  /** The read of this number, or any, has brought what there was; without a number nobody waits for it any more. */
  function renew(query: Query, at: number, number?: number): void {
    const own = old.get(query)
    if (own === undefined) return
    const left = number === undefined ? [] : own.filter(({ read }) => read >= number)
    if (left.length === own.length) return
    const [first] = own
    if (left.length > 0) old.set(query, left)
    else old.delete(query)
    if (old.size === 0) sums.count('tab_old_seconds', (at - oldSince) / 1000)
    if (number === undefined || first?.age === undefined) return
    const { heardAt, age } = first
    /* Drawn, and not only received: a long table takes longer than its answer. */
    requestAnimationFrame(() => {
      setTimeout(() => {
        const ms = now() - heardAt
        if (ms >= 0 && ms < SHOWN_MAX_MS) sums.observe('fresh', (age + ms) / 1000, 'screen')
      })
    })
  }

  function announce(own: Leaving): void {
    leaving = own
    setTimeout(() => {
      if (leaving === own) leaving = undefined
    })
  }

  /** `queryFn` is called again for each page of a list and for each new try, and `$fetch` in it sends the request in the same task. */
  function follow(query: Query, own: Leaving): void {
    leavings.set(query, own)
    const { options } = query
    if (typeof options.queryFn !== 'function') return
    const queryFn = followed.get(options.queryFn) ?? options.queryFn
    options.queryFn = (context) => {
      announce(own)
      return queryFn(context)
    }
    followed.set(options.queryFn, queryFn)
  }

  /** The read has ended, and nobody has answered. */
  function giveUp(query: Query, read: Read | undefined, at: number, pause = 0): void {
    if (read?.isOwing) overtaken.add(query)
    repeat(query, at, pause)
  }

  /** Called off: `cancelQueries` before a change is shown ahead, a page that was left, `reset`. The library tells of it in several ways, or not
   *  at all, but its promise always knows. */
  function heedCancel(query: Query, read: Read): void {
    queueMicrotask(() => {
      query.promise?.catch((error: unknown) => {
        if (error instanceof CancelledError && reads.get(query) === read) giveUp(query, read, now())
      })
    })
  }

  const stopReads = cache.subscribe((event) => {
    if (event.type === 'removed') {
      reads.delete(event.query)
      waiting.delete(event.query)
      overtaken.delete(event.query)
      urgent.delete(event.query)
      caused.delete(event.query)
    }
    if (event.type === 'removed' || (event.type === 'observerRemoved' && !event.query.isActive())) {
      pay(event.query)
      renew(event.query, now())
    }
    if (event.type !== 'updated') return
    const { query, action } = event
    const failure =
      action.type === 'error'
        ? action
        : action.type === 'success' && action.data instanceof Unread
          ? action.data
          : undefined
    const at = now()
    const read = reads.get(query)
    if (action.type === 'fetch') {
      const isPart = action.meta?.fetchMore !== undefined
      const isKnownOld = query.state.isInvalidated && isLiveQuery(query)
      const isOwing = [waiting.delete(query), overtaken.delete(query), read?.isOwing, isKnownOld].includes(true)
      if (isPart && isOwing) overtaken.add(query)
      /* On a connection that has died without a word a read hangs, for a minute in some browsers: whoever has asked for it, the screen is
         old until it is answered. */
      if (query.state.isInvalidated && query.isActive() && isLiveQuery(query)) {
        owe(query)
        changed()
      }
      lastRead += 1
      let rest = 0
      const started: Read = {
        endedAt: read?.endedAt ?? Number.NEGATIVE_INFINITY,
        rest: read?.rest ?? REST_MS,
        number: lastRead,
        startedAt: at,
        isOwing: isOwing && !isPart && hasData(query),
        isPart,
      }
      reads.set(query, started)
      /* The library calls `queryFn` right after this event. */
      follow(query, {
        query,
        isCaused: caused.delete(query),
        setRest(ms) {
          started.rest = rest = Math.max(rest, ms)
        },
      })
      heedCancel(query, started)
    } else if (failure === undefined && action.type === 'success' && action.manual !== true && read) {
      read.endedAt = at
      if (!read.isPart) {
        read.isOwing = false
        renew(query, at, read.number)
        const since = owed.get(query)
        if (since !== undefined && read.number > since) pay(query)
      }
      repeat(query, at)
    } else if (failure !== undefined) {
      if (describeFailure(failure.error).kind === 'aborted') giveUp(query, read, at, REST_MS)
      else if (isOutage(failure.error)) {
        if (query.isActive() && isLiveQuery(query)) {
          owe(query)
          changed()
        }
        giveUp(query, read, at, OUTAGE_MS)
      } else {
        /* A refusal is an answer, and the page speaks of it itself. */
        if (read) read.isOwing = false
        pay(query)
        renew(query, at)
        repeat(query, at)
      }
    }
  })
  const stopWrites = client.getMutationCache().subscribe((event) => {
    if (event.type === 'updated' && ['pending', 'success', 'error'].includes(event.action.type)) {
      actedAt = now()
      arm()
    }
  })

  /** The person of this tab has just acted, and the query has not been read since. */
  const isOwn = (query: Query, at: number): boolean =>
    at - actedAt < ACTED_MS && (reads.get(query)?.startedAt ?? Number.NEGATIVE_INFINITY) < actedAt

  /** `pause`: not sooner than after so many ms. */
  function plan(query: Query, at: number, pause = 0): void {
    const {
      startedAt = Number.NEGATIVE_INFINITY,
      endedAt = Number.NEGATIVE_INFINITY,
      rest = REST_MS,
    } = reads.get(query) ?? {}
    /* It would be cut off by the next change again and again, so it goes on, and is repeated when it has ended and the rest is over. One that
       was called off without a word is `fetching` for ever and has no promise. */
    if (query.state.fetchStatus !== 'idle' && query.promise !== undefined) {
      overtaken.add(query)
      if (query.isActive()) owe(query)
      return
    }
    const isBack = at - backAt < BACK_MS && startedAt < backAt
    const isRested = urgent.has(query) || isOwn(query, at) || isBack || endedAt > at
    const rested = isRested ? 0 : endedAt + Math.max(rest, pauseOf(query))
    const dueAt = Math.max(at + (isBack ? 0 : MERGE_MS), rested, at + pause)
    const known = waiting.get(query)
    /* The read that waits already will bring this change too. */
    if (known !== undefined && known.askedAt <= at && known.dueAt <= dueAt) return
    waiting.set(query, { askedAt: at, dueAt })
  }

  function repeat(query: Query, at: number, pause?: number): void {
    if (!overtaken.delete(query)) {
      urgent.delete(query)
      return
    }
    plan(query, at, pause)
    arm()
  }

  function readDue(): void {
    const at = now()
    const due = new Set<Query>()
    for (const [query, one] of waiting) {
      if (momentOf(one, at) > at || !isLookedAt(query)) continue
      due.add(query)
      waiting.delete(query)
      if (query.isActive()) caused.add(query)
    }
    if (due.size > 0) readAgain(client, due)
    arm()
  }

  function arm(): void {
    clearTimeout(timer)
    timer = undefined
    /* Nobody looks. The moments drawn stay as they are: what is overdue is read when the tab is shown. */
    const awaited = [...waiting].filter(([query]) => isLookedAt(query))
    if (awaited.length === 0 || isHeld || isShownAhead(client)) return
    const at = now()
    const dueAt = Math.min(...awaited.map(([, one]) => momentOf(one, at)))
    timer = setTimeout(readDue, Math.max(0, dueAt - at))
  }

  function seen(): void {
    if (!isWatched()) for (const query of old.keys()) renew(query, now())
    arm()
  }
  document.addEventListener('visibilitychange', seen)

  function clear(): void {
    waiting.clear()
    overtaken.clear()
    urgent.clear()
    caused.clear()
    owed.clear()
    old.clear()
    arm()
  }

  return {
    mark(concerns, { isLoss = false, isAtOnce = false, age, isPushed = () => false, amongMs = 0 } = {}) {
      const concerned = new Set(cache.findAll({ predicate: concerns }))
      if (concerned.size === 0) return 'idle'
      /* At once: a page opened before the read has to know that what the cache holds is old. */
      void client.invalidateQueries({ predicate: (query) => concerned.has(query), refetchType: 'none' })
      const at = now()
      const pushed = new Set([...concerned].filter((query) => isPushed(query)))
      const shown = [...concerned].filter((query) => query.isActive())
      const read = shown.filter((query) => !pushed.has(query))
      const isAwaited = read.every((query) => waiting.has(query) || overtaken.has(query))
      const outcome = shown.length === 0 ? 'idle' : read.length === 0 ? 'pushed' : isAwaited ? 'merged' : 'read'
      for (const query of concerned) {
        /* Whoever has made the change does not count: it is about the screen of another person. */
        if (!isOwn(query, at)) grow(query, at, age)
        if (isAtOnce) urgent.add(query)
        if (!pushed.has(query)) plan(query, at, Math.random() * amongMs)
        if (isLoss && query.isActive()) owed.set(query, lastRead)
      }
      if (owed.size > 0) changed()
      arm()
      return outcome
    },
    show(query) {
      /* The other pages of a list are asked for all the same. */
      caused.add(query)
      void client.refetchQueries({ predicate: (one) => one === query }, { cancelRefetch: false })
    },
    isBehind: () => owed.size > 0,
    firstRead: () =>
      new Promise((resolve) => {
        const isAnswered = (): boolean => {
          const queries = cache.getAll()
          return queries.length === 0 || queries.some(hasData)
        }
        if (isAnswered()) resolve()
        const stopWaiting = cache.subscribe(() => {
          if (!isAnswered()) return
          stopWaiting()
          resolve()
        })
      }),
    underWay() {
      const own = cache
        .getAll()
        .flatMap(({ state, promise }) => (state.fetchStatus === 'fetching' && promise ? [promise] : []))
      return own.length === 0 ? undefined : Promise.allSettled(own)
    },
    back() {
      backAt = now()
      for (const one of waiting.values()) one.dueAt = Math.min(one.dueAt, backAt)
      arm()
    },
    expire(concerns) {
      void client.invalidateQueries({ predicate: concerns, refetchType: 'none' })
    },
    startedAt: (query) => reads.get(query)?.startedAt,
    leaving: () => leaving,
    goesOn(query, isAsked) {
      const own = leavings.get(query)
      if (own) announce(isAsked ? { ...own, isCaused: false } : own)
    },
    hold(next) {
      isHeld = next
      arm()
    },
    clear,
    stop() {
      clear()
      reads = new WeakMap()
      stopReads()
      stopWrites()
      document.removeEventListener('visibilitychange', seen)
    },
  }
}
