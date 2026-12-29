/* LIVE MESSAGES IN THE TAB. A query names the tables it is made of (`meta: { live: ['claims'] }`), and is read again when they change; the
   page does nothing else.

   A portal calls `provideRealtime` on every page, so what stands here is the least that has to be there from the first moment: who is signed in,
   what has been read and when. The rest is `./machine.ts`, and it comes after the first screen. */

import { useQueryClient } from '@tanstack/vue-query'
import type { Centrifuge } from 'centrifuge'
import { getCurrentScope, type MaybeRefOrGetter, onScopeDispose, type Ref, shallowReadonly, toValue, watch } from 'vue'

import { currentAccess, isReadFailure, isSignedIn, type SessionStore, userOf } from '../../access/client/store.ts'
import { firstDrawn, firstScreen } from '../../deploy-guard/runtime/first-screen.client.ts'
import { isFields } from '../../errors/fields.ts'
import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { liveLists } from '../../tables/live-lists.ts'
import type { RealtimePositions, Told } from '../types.ts'
import { noteReads, wrapFetch } from './early.ts'
import { isLive, isLiveQuery } from './is-live.ts'
import type { Step } from './life.ts'
import type { Machine, startMachine } from './machine.ts'
import { atRest, firstRead, wait } from './rest.ts'
import { isShownAhead } from './shown-ahead.ts'
import { OFF, state } from './state.ts'
import { client, closeStreams, isBrowser, type Listener, listeners, openItems, steps, tab } from './tab.ts'

export type { Changed, Live, RealtimePositions, Told } from '../types.ts'
export type { Step as RealtimeStep } from './life.ts'
export { type RealtimeState, useRealtimeState } from './state.ts'
export { useUnread } from './unread.ts'
export { joinStream, type StreamEnd, type StreamHandlers } from './join-stream.ts'
export type { Position } from '../protocol.ts'

type QueryClient = ReturnType<typeof useQueryClient>

/* The file did not come: a rollout, a lost network. */
const LOAD_AGAIN_MS = 30_000

export interface Handler<Data> {
  /** Once for each message, in the order of its circle. The queries it writes into name the topic in their `live`. */
  apply: (client: QueryClient, data: Data) => void
  /** A sound, a notification: in one tab of the browser, however many hear the message. */
  ring: (data: Data) => void
}

/** What to do with the data that come by themselves, for each `Told` of the topics: `apply`, `ring` or both. */
export type RealtimeHandlers<Topics extends object> = {
  [Topic in keyof Topics as Topics[Topic] extends Told<object> ? Topic : never]:
    | (Pick<Handler<Topics[Topic]>, 'apply'> & Partial<Handler<Topics[Topic]>>)
    | (Pick<Handler<Topics[Topic]>, 'ring'> & Partial<Handler<Topics[Topic]>>)
}

/** `undefined`: nobody. Another session of the same person has circles of its own. */
function visitorOf(store: SessionStore): string | undefined {
  const session: unknown = isFields(store.data) ? store.data.session : undefined
  return isSignedIn(store) && isFields(session) ? `${userOf(store)?.id ?? ''} ${String(session.id)}` : undefined
}

/** Who he is and what he may, in a word. */
const personOf = (store: SessionStore): string => JSON.stringify({ ...userOf(store), updatedAt: undefined })

export interface RealtimeClientOptions {
  /** Where the connection is, `https://live.example.com`: for a page that does not stand on the portal's own host. */
  url?: string
  /** Headers of every request for a pass, for a portal whose session is not in a cookie: `() => ({ authorization: … })`. Asked anew each time. */
  headers?: () => HeadersInit
}

/**
 * Once, in a plugin after those of the session and of vue-query (or in the layout): connects the tab of a signed-in person and keeps every
 * query with `meta.live` fresh.
 */
export function provideRealtime<Topics extends object = object>(
  ...[handlers, options]: [keyof RealtimeHandlers<Topics>] extends [never]
    ? [handlers?: Record<string, never>, options?: RealtimeClientOptions]
    : [handlers: RealtimeHandlers<Topics>, options?: RealtimeClientOptions]
): void {
  if (!isBrowser) return
  const { session } = currentAccess()
  const queries = useQueryClient()
  const cache = queries.getQueryCache()
  const plain = wrapFetch()
  const stopNoting = noteReads(queries)
  /* For the inspection of pages: from now on a read has to say what it is made of. */
  Reflect.set(queries, Symbol.for('nuxt-stack:live'), true)
  state.value = { is: 'off', isStarting: true }

  let visitor: string | undefined
  let person: string | undefined

  /* What the machinery does with all that is live on the screen, before it is there or when it does not come. */
  let isOwed = false
  function readOwed(): void {
    if (!isOwed || isShownAhead(queries)) return
    isOwed = false
    /* A read that left before is repeated: of a query by `createQueryClient`. */
    void queries.invalidateQueries({ predicate: isLiveQuery })
    for (const list of liveLists.keys()) {
      if (isLive({ live: list.live() })) void Promise.resolve(list.underWay()).then(() => list.read())
    }
  }

  async function open(whose: string): Promise<void> {
    const isWanted = (): boolean => visitor === whose
    /* A page drawn ahead of a click that may never come. */
    if (Reflect.get(document, 'prerendering') === true) {
      await new Promise((resolve) => {
        document.addEventListener('prerenderingchange', resolve, { once: true })
      })
    }
    /* A page whose reads drag on does not keep it longer than any other thing that waits for the first screen. */
    await Promise.race([firstScreen(), firstDrawn.then(() => atRest(cache))])
    await firstRead(cache)
    while (isWanted()) {
      /* oxlint-disable-next-line no-await-in-loop -- again and again, until it is there */
      const loaded = await importQuietly(() => import('./machine.ts')).catch(() => undefined)
      if (!isWanted()) return
      if (loaded) {
        tab.machine ??= start(loaded.startMachine)
        tab.machine.open(whose)
        return
      }
      state.value = OFF
      /* oxlint-disable-next-line no-await-in-loop */
      await wait(LOAD_AGAIN_MS)
    }
  }

  function start(machineOf: typeof startMachine): Machine {
    stopNoting()
    return machineOf({ ...options, queries, session, plain, handlers: new Map(Object.entries(handlers ?? {})) })
  }

  /* Nobody will tell this tab of what its own person has just written. */
  const stopWrites = queries.getMutationCache().subscribe((event) => {
    if (event.type !== 'updated' || visitor === undefined) return
    const isWritten = event.action.type === 'success'
    if (!tab.machine) {
      isOwed ||= isWritten
      readOwed()
    } else if (isWritten) tab.machine.wrote()
  })

  const stopSession = watch(
    () => session.value,
    (store) => {
      /* Neither is an answer: nobody has signed out because of them. */
      if (store.isPending || isReadFailure(store)) return
      const next = visitorOf(store)
      const former = person
      person = personOf(store)
      if (next === visitor) {
        /* His rights stand behind every answer, and no query can name them. A rest is for changes of others, not for who he is. */
        if (next === undefined) state.value = OFF
        else if (person !== former) {
          if (tab.machine) tab.machine.readAll()
          else {
            isOwed = true
            readOwed()
          }
        }
        return
      }
      if (visitor !== undefined) {
        tab.machine?.close()
        closeStreams()
        tab.seeds = undefined
      }
      visitor = next
      state.value = next === undefined ? OFF : { is: 'off', isStarting: true }
      if (next !== undefined) void open(next)
    },
    { immediate: true, flush: 'sync' },
  )

  if (getCurrentScope()) {
    onScopeDispose(() => {
      visitor = undefined
      stopSession()
      stopWrites()
      stopNoting()
      tab.machine?.stop()
      closeStreams()
      tab.machine = undefined
      state.value = OFF
    })
  }
}

/** The positions that came with the first read of the page (`realtime.positions` on the server), as soon as they are here: without them the
 *  tab reads its screen once more after it has connected. */
export function seedRealtime(positions: RealtimePositions): void {
  if (!isBrowser) return
  tab.seeds = { ...positions, ...tab.seeds }
  tab.machine?.seed(positions)
}

/**
 * Every message of these topics while the component lives. For what is not a query: a sound, a mark, a progress.
 *
 *     useRealtime<Topics>({ shifts: ({ groupId }) => { … } })
 */
export function useRealtime<Topics extends object>(heard: {
  [Topic in keyof Topics]?: (data: Topics[Topic]) => void
}): void {
  if (!isBrowser) return
  for (const [topic, listener] of Object.entries<Listener | undefined>(heard)) {
    if (!listener) continue
    const others = listeners.get(topic) ?? new Set()
    listeners.set(topic, others.add(listener))
    onScopeDispose(() => {
      others.delete(listener)
    })
  }
}

/** An open record, `kind/id`: its changes are heard while the component lives. The queries that show it name the row, `['claims', id]`. */
export function useItem(item: MaybeRefOrGetter<`${string}/${string}` | undefined>): void {
  if (!isBrowser) return
  watch(
    () => toValue(item),
    (current, _former, onCleanup) => {
      if (current === undefined) return
      const turn = (by: 1 | -1): void => {
        openItems.set(current, (openItems.get(current) ?? 0) + by)
        tab.machine?.setItems()
      }
      turn(1)
      onCleanup(() => turn(-1))
    },
    { immediate: true },
  )
}

/** The last steps of the connection, for tests and for a look into a tab that misbehaves. */
export const realtimeSteps = (): readonly Step[] => steps

/** The client of the SDK, for channels of the project's own; another person and another session have another one. */
export const useRealtimeClient = (): Readonly<Ref<Centrifuge | undefined>> => shallowReadonly(client)

/** The server has closed the connection for good, or the person's circles are known to have changed: a new pass, and a new attempt if there
 *  is no connection. */
export const reviveRealtime = (): void => tab.machine?.renew()
