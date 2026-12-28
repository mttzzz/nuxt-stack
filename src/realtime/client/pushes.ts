/* A DIFFERENCE THAT COMES BY ITSELF. The answer of some queries names a channel (`pushedOn` of a live read): a tab that has joined it is sent
   what has changed, and does not read. The mark of the change comes too, and it is the truth: the tab waits a little for the push that has
   seen what the mark speaks of, and reads if there is none. A pod that has died, a gate that is silent and a message that was lost all come
   to that, and the read leads to the channel of a pod that lives. */

import type { Query, QueryClient } from '@tanstack/vue-query'

import { isFields } from '../../errors/fields.ts'
import { covers } from '../place.ts'
import { CHANNEL_HEADER, PUSH, type Push } from '../protocol.ts'
import type { Connection } from './connection.ts'
import type { Kept } from './kept.ts'
import type { Clock, Rereads } from './rereads.ts'

/* A pod that has not written the change itself hears of it by its next look, a quarter of a second at most; twice that for a busy one. */
const LOOK_MS = 500
const WAIT_MAX_MS = 1_500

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
  /** Have come while the query was being read: its answer may be older or newer than they. */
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
  /** Asks the server for a pass, by a read of the same address: whoever may not read it gets none. */
  passOf: (query: Query, url: string, item: string) => Promise<string | undefined>
  clock: Clock
}

export function createPushes({ client, connection, kept, rereads, passOf, clock: { now } }: PushesOptions): Pushes {
  const watches = new Map<Query, Watch>()

  function read(query: Query): void {
    rereads.mark((one) => one === query)
  }

  function leave(query: Query, isRead: boolean): void {
    const watch = watches.get(query)
    if (!watch) return
    watches.delete(query)
    clearTimeout(watch.timer)
    watch.leave()
    if (isRead || watch.marks.length > 0) read(query)
  }

  function arm(query: Query, watch: Watch): void {
    clearTimeout(watch.timer)
    const [first] = watch.marks
    watch.timer = first && setTimeout(() => leave(query, true), first.due - now())
  }

  function take(query: Query, watch: Watch, push: Push): void {
    if (watches.get(query) !== watch) return
    if (push.isOver) {
      leave(query, false)
      return
    }
    if (query.state.fetchStatus !== 'idle') {
      watch.held.push(push)
      return
    }
    const { at, to, difference } = push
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
    watch.marks = watch.marks.filter((mark) => !covers(at, mark.at))
    arm(query, watch)
    rereads.show(query)
  }

  const stopLooking = client.getQueryCache().subscribe(({ type, query }) => {
    if (type === 'removed' || (type === 'observerRemoved' && !query.isActive())) {
      leave(query, false)
      return
    }
    const watch = type === 'updated' && query.state.fetchStatus === 'idle' ? watches.get(query) : undefined
    for (const push of watch?.held.splice(0) ?? []) take(query, watch!, push)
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
        left: () => leave(query, false),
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
      watch.marks.push({ at, due: now() + watch.pause + Math.min(LOOK_MS + 2 * watch.run, WAIT_MAX_MS) })
      if (watch.marks.length === 1) arm(query, watch)
      return true
    },
    clear,
    stop() {
      clear()
      stopLooking()
      document.removeEventListener('visibilitychange', hide)
    },
  }
}
