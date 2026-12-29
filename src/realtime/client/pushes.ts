/* A DIFFERENCE THAT COMES BY ITSELF. The answer of some queries names a channel (`pushedOn` of a live read): a tab that has joined it is sent
   what has changed, and does not read. The mark of the change comes too, and it is the truth: the tab waits a little for the push that has
   seen what the mark speaks of, and reads if there is none. A pod that has died, a gate that is silent and a message that was lost all come
   to that, and the read leads to the channel of a pod that lives. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { isFields } from '../../errors/fields.ts'
import { timeoutSignal } from '../../errors/index.ts'
import { covers, isBefore } from '../place.ts'
import { CHANNEL_HEADER, JOIN_HEADER, PUSH, type Push, REREAD_HEADER } from '../protocol.ts'
import type { Connection } from './connection.ts'
import type { Kept } from './kept.ts'
import type { Clock, Rereads } from './rereads.ts'
import { isShownAhead } from './shown-ahead.ts'

/* A pod that has not written the change itself hears of it by its next look, a quarter of a second at most; twice that for a busy one. */
const LOOK_MS = 500
const WAIT_MAX_MS = 1_500
const PASS_MS = 10_000
/* The person has lost the right. Everything else that is no pass, a pod of another version or a busy one, says only that there is no channel. */
const REFUSALS = new Set([401, 403, 404])
/* Not let in: every answer names the channel, and while the pods are being replaced each would be a question for nothing. */
const SHUT_MS = 60_000

const PRICE = /(?:^|,)\s*run;dur=(?<ms>[\d.]+)/u
const PAUSE = /(?:^|,)\s*push;dur=(?<ms>[\d.]+)/u

const msOf = (name: RegExp, timing: string): number => Number(name.exec(timing)?.groups?.ms ?? 0)

interface Watch {
  item: string
  tables: ReadonlySet<string>
  leave: () => void
  isJoined: boolean
  /** What the pushes have seen. */
  seen?: string | undefined
  /** How long a push may take, and how far apart they are. */
  run: number
  pause: number
  /** Marks that no push has covered yet, and when the waiting is over. */
  marks: { at: string; due: number }[]
  /** Have come while the query was being read, whose answer may be older or newer than they, or while the screen showed a change of the
   *  person's own that they do not know of. */
  held: Push[]
  timer?: ReturnType<typeof setTimeout> | undefined
}

export interface Pushes {
  /** An answer has come from the server for this address. */
  answered: (query: Query, url: string, headers: Headers) => void
  /** The query shows already what the mark speaks of. */
  hasSeen: (query: Query, table: string, at: unknown) => boolean
  /** `true`: a push is waited for. */
  isAwaited: (query: Query, table: string, at: unknown) => boolean
  /** The connection is gone, or the circles are others. */
  clear: () => void
  stop: () => void
}

export interface PushesOptions {
  client: QueryClient
  connection: () => Pick<Connection, 'watch'> | undefined
  kept: Pick<Kept, 'push' | 'confirm'>
  rereads: Pick<Rereads, 'mark' | 'show'>
  /** That of the browser: a question for a pass is no read of the query. */
  ask: (url: string, init: RequestInit) => Promise<Response>
  clock: Clock
}

export function createPushes({ client, connection, kept, rereads, ask, clock: { now } }: PushesOptions): Pushes {
  const watches = new Map<Query, Watch>()
  /** When the channel was refused. */
  const shut = new WeakMap<Query, number>()

  function read(query: Query): void {
    rereads.mark((one) => one === query)
  }

  function leave(query: Query, isRead: boolean): void {
    const watch = watches.get(query)
    if (!watch) return
    watches.delete(query)
    clearTimeout(watch.timer)
    watch.leave()
    if (isRead || watch.marks.length > 0 || watch.held.length > 0) read(query)
  }

  /** At the same address: the right to the channel is the right to the answer. */
  async function passOf(query: Query, url: string, item: string): Promise<string | undefined> {
    const headers = { [REREAD_HEADER]: '1', [JOIN_HEADER]: item }
    const answer = await ask(url, { headers, cache: 'no-cache', signal: timeoutSignal(PASS_MS) })
    void answer.body?.cancel()
    /* The page has to know. */
    if (REFUSALS.has(answer.status)) read(query)
    return answer.headers.get(JOIN_HEADER) ?? undefined
  }

  function arm(query: Query, watch: Watch): void {
    clearTimeout(watch.timer)
    const [first] = watch.marks
    watch.timer = first && setTimeout(() => leave(query, true), first.due - now())
  }

  function take(query: Query, watch: Watch, push: Push): void {
    if (watches.get(query) !== watch) return
    /* Switched off, it shows nothing, and its next answer has to be of its own time. */
    if (push.isOver || !query.isActive()) {
      leave(query, push.difference !== undefined)
      return
    }
    const { at, to, difference } = push
    if (at !== undefined && watch.seen !== undefined && isBefore(at, watch.seen)) return
    if (query.state.fetchStatus !== 'idle' || isShownAhead(client)) {
      watch.held.push(push)
      cover(query, watch, at)
      return
    }
    const isShown =
      at !== undefined &&
      to !== undefined &&
      ((difference !== undefined && kept.push(query, difference)) || kept.confirm(query, to))
    if (!isShown) {
      watch.marks = []
      arm(query, watch)
      read(query)
      return
    }
    watch.seen = at
    cover(query, watch, at)
    rereads.show(query)
  }

  /** These marks wait no longer: the push has seen what they speak of. */
  function cover(query: Query, watch: Watch, at = ''): void {
    watch.marks = watch.marks.filter((mark) => !covers(at, mark.at))
    arm(query, watch)
  }

  function release(query: Query, watch: Watch): void {
    if (query.state.fetchStatus !== 'idle' || isShownAhead(client)) return
    for (const push of watch.held.splice(0)) take(query, watch, push)
  }

  const stopLooking = client.getQueryCache().subscribe(({ type, query }) => {
    const watch = watches.get(query)
    if (!watch) return
    const isLeft = type === 'observerRemoved' || type === 'observerOptionsUpdated'
    if (type === 'removed' || (isLeft && !query.isActive())) leave(query, false)
    else if (type === 'updated') release(query, watch)
  })
  const stopWrites = client.getMutationCache().subscribe(() => {
    for (const [query, watch] of watches) release(query, watch)
  })
  /* A tab nobody looks at is no reason to run a query. */
  function hide(): void {
    if (document.visibilityState === 'hidden') clear()
  }
  document.addEventListener('visibilitychange', hide)

  function clear(): void {
    for (const query of Array.from(watches.keys())) leave(query, false)
  }

  return {
    answered(query, url, headers) {
      const [item, tables = ''] = (headers.get(CHANNEL_HEADER) ?? '').split(' ')
      const timing = headers.get('server-timing') ?? ''
      const run = msOf(PRICE, timing)
      const pause = msOf(PAUSE, timing)
      const known = watches.get(query)
      if (known) Object.assign(known, { run, pause })
      if (!item || known || !query.isActive() || document.visibilityState === 'hidden') return
      const age = now() - (shut.get(query) ?? Number.NEGATIVE_INFINITY)
      if (age >= 0 && age < SHUT_MS) return
      const watch: Watch = {
        item,
        tables: new Set(tables.split(',')),
        leave: () => {},
        isJoined: false,
        run,
        pause,
        marks: [],
        held: [],
      }
      const left = connection()?.watch(item, {
        passOf: () => passOf(query, url, item),
        joined() {
          watch.isJoined = true
          /* What has changed since the answer and before this moment was pushed to nobody here. */
          read(query)
        },
        left() {
          shut.set(query, now())
          leave(query, false)
        },
        message(frame) {
          if (isFields(frame) && frame.t === PUSH && isFields(frame.d)) take(query, watch, frame.d)
        },
      })
      if (!left) return
      watch.leave = left
      watches.set(query, watch)
    },
    hasSeen(query, table, at) {
      const { seen, tables } = watches.get(query) ?? {}
      return seen !== undefined && tables!.has(table) && typeof at === 'string' && covers(seen, at)
    },
    isAwaited(query, table, at) {
      const watch = watches.get(query)
      if (!watch?.isJoined || !watch.tables.has(table) || typeof at !== 'string') return false
      if (watch.held.some((push) => push.at !== undefined && covers(push.at, at))) return true
      watch.marks.push({ at, due: now() + watch.pause + Math.min(LOOK_MS + 2 * watch.run, WAIT_MAX_MS) })
      if (watch.marks.length === 1) arm(query, watch)
      return true
    },
    clear,
    stop() {
      clear()
      stopLooking()
      stopWrites()
      document.removeEventListener('visibilitychange', hide)
    },
  }
}
