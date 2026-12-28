/* LIVE MESSAGES IN THE TAB. A query names the tables it is made of (`meta: { live: ['claims'] }`), and is read again when they change; the
   page does nothing else. The connection is an improvement, never the only way: without it, or before it, every page works by its own
   rules, and none of its failures is told to the person. */

import { type Query, useQueryClient } from '@tanstack/vue-query'
import type { Centrifuge } from 'centrifuge'
import {
  getCurrentScope,
  type MaybeRefOrGetter,
  onScopeDispose,
  type Ref,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
} from 'vue'

import { currentAccess, isReadFailure, isSignedIn, type SessionStore, userOf } from '../../access/client/store.ts'
import { firstScreen } from '../../deploy-guard/runtime/first-screen.client.ts'
import { isFields } from '../../errors/fields.ts'
import { createLogger } from '../../sentry/runtime/client-logger.ts'
import { type Circle, REREAD_HEADER } from '../protocol.ts'
import type { RealtimePositions, Told } from '../types.ts'
import type { Connection, createConnection, RealtimeState } from './connection.ts'
import { trustConnection } from './freshness.ts'
import { isOverdue, watchLife } from './life.ts'
import { isLiveQuery, isMadeOf, isOfRow } from './live.ts'
import { createProof, type Proof } from './proof.ts'
import { CLOCK, createRereads, type Rereads } from './rereads.ts'

export type { Changed, Live, RealtimePositions, Told } from '../types.ts'
export type { RealtimeState } from './connection.ts'

type QueryClient = ReturnType<typeof useQueryClient>

/** What to do with the data that come by themselves, for each `Told` of the topics. */
export type RealtimeHandlers<Topics extends object> = {
  [Topic in keyof Topics as Topics[Topic] extends Told<object> ? Topic : never]: {
    /** Once for each message, in the order of its circle. The queries it writes into name the topic in their `live`. */
    apply: (client: QueryClient, data: Topics[Topic]) => void
  }
}

/* The server sends what the common type of the topics says. */
type Listener = (data: never) => void

const logger = createLogger('realtime')

/* What a page waits for is the connection first: it says what has been missed. Longer than this the person does not wait. */
const PATIENCE_MS = 3000
/* The code of the SDK did not come: a rollout, a lost network. */
const LOAD_AGAIN_MS = 30_000
const SEEN_MAX = 200

/* One connection for a tab, whoever asks. Nothing of this is touched on the server, where it would be shared by all visitors. */
const isBrowser = typeof window !== 'undefined'
const state = shallowRef<RealtimeState>('off')
const client = shallowRef<Centrifuge>()
const listeners = new Map<string, Set<Listener>>()
const openItems = new Map<string, number>()
let connection: Connection | undefined
let proof: Proof | undefined
/* Given with the first read, before the connection is there. */
let seeds: RealtimePositions | undefined
let rereads: Rereads | undefined
let isWrapped = false

const setItems = (): void => connection?.setItems(openItems.keys())

/** `undefined`: nobody. Another session of the same person has circles of its own. */
function visitorOf(store: SessionStore): string | undefined {
  const session: unknown = isFields(store.data) ? store.data.session : undefined
  return isSignedIn(store) && isFields(session) ? `${userOf(store)?.id ?? ''} ${String(session.id)}` : undefined
}

const COST = /(?:^|,)\s*run;dur=(?<ms>[\d.]+)/u

/* A read caused by a mark waits for its turn on the server behind those of a person, and no cache may answer it. What any read costs the
   server is said in the answer. */
function wrapFetch(): void {
  if (isWrapped) return
  isWrapped = true
  const { fetch: original } = globalThis
  async function sent(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const leaving = rereads?.leaving()
    if (!leaving) return original(input, init)
    const response = await (leaving.isCaused ? reread(input, init) : original(input, init))
    const { ms } = COST.exec(response.headers.get('server-timing') ?? '')?.groups ?? {}
    if (ms !== undefined) leaving.setCost(Number(ms))
    return response
  }
  function reread(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const isRequest = input instanceof Request
    if (new URL(isRequest ? input.url : input, location.href).origin !== location.origin) return original(input, init)
    const headers = new Headers(init?.headers ?? (isRequest ? input.headers : undefined))
    headers.set(REREAD_HEADER, '1')
    /* An answer that has not changed still comes as an empty 304. */
    return original(input, { ...init, headers, cache: 'no-cache' })
  }
  globalThis.fetch = Object.assign(sent, original)
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** The SDK comes with it. `undefined`: not needed any more. */
async function loadConnection(isWanted: () => boolean): Promise<typeof createConnection | undefined> {
  while (isWanted()) {
    try {
      /* oxlint-disable-next-line no-await-in-loop -- again and again, until it is there */
      const loaded = await import('./connection.ts')
      return loaded.createConnection
    } catch {
      /* oxlint-disable-next-line no-await-in-loop */
      await wait(LOAD_AGAIN_MS)
    }
  }
  return undefined
}

function isOfItem(query: Query, item: string): boolean {
  const at = item.indexOf('/')
  return isOfRow(query, item.slice(0, at), item.slice(at + 1))
}

function attempt(topic: string, work: () => void): void {
  try {
    work()
  } catch (error) {
    logger.error(`${topic}: the handler of the project has thrown`, error)
  }
}

const idsOf = (data: unknown): string[] | undefined =>
  isFields(data) && Array.isArray(data.ids) ? data.ids.map(String) : undefined

/**
 * Once, in a plugin after those of the session and of vue-query (or in the layout): connects the tab of a signed-in person and keeps every
 * query with `meta.live` fresh.
 */
export function provideRealtime<Topics extends object = object>(
  ...[handlers]: [keyof RealtimeHandlers<Topics>] extends [never] ? [] : [handlers: RealtimeHandlers<Topics>]
): void {
  if (!isBrowser) return
  const { session } = currentAccess()
  const queries = useQueryClient()
  const applied = new Map<string, { apply: (client: QueryClient, data: never) => void }>(Object.entries(handlers ?? {}))
  const reading = (rereads = createRereads(queries))
  wrapFetch()

  let visitor: string | undefined
  let patience: ReturnType<typeof setTimeout> | undefined
  let wasOn = false

  const settle = trustConnection(queries, {
    isSure(query) {
      const from = proof?.provenFrom()
      return (
        state.value === 'on' &&
        connection !== undefined &&
        from !== undefined &&
        !query.state.isInvalidated &&
        (reading.startedAt(query) ?? 0) >= from &&
        !isOverdue(connection.heardAt(), CLOCK.now())
      )
    },
    isComing: () => patience !== undefined,
  })

  function setState(next: RealtimeState): void {
    state.value = next
    clearTimeout(patience)
    patience = undefined
    const isComing = next === 'connecting' && wasOn
    reading.hold(isComing)
    if (isComing) {
      patience = setTimeout(() => {
        patience = undefined
        reading.hold(false)
        settle()
      }, PATIENCE_MS)
      return
    }
    wasOn ||= next === 'on'
    /* What was missed comes with the connection, in the same task. */
    queueMicrotask(settle)
  }

  const seen = new Set<string>()
  function receive(circle: Circle, frame: unknown, offset: number | undefined): void {
    if (!isFields(frame) || typeof frame.t !== 'string') return
    const { t: topic, d: data, i: id } = frame
    const n = typeof frame.n === 'number' ? frame.n : undefined
    proof?.heard(circle, offset, n)
    if (topic === '@resync') {
      reading.mark(isLiveQuery, n)
      return
    }
    if (typeof id === 'string') {
      if (seen.has(id)) return
      seen.add(id)
      if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value!)
    }
    const handler = applied.get(topic)
    if (handler) {
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server sends what the common type of the topics says */
      attempt(topic, () => handler.apply(queries, data as never))
      /* An answer that left the server before the message would put the former data over it. */
      reading.mark((query) => query.state.fetchStatus !== 'idle' && isMadeOf(query, topic), n)
    } else {
      const ids = idsOf(data)
      reading.mark((query) => isMadeOf(query, topic, ids), n)
    }
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
    for (const listener of listeners.get(topic) ?? []) attempt(topic, () => listener(data as never))
  }

  function close(): void {
    connection?.close()
    proof?.stop()
    connection = undefined
    proof = undefined
    client.value = undefined
    reading.clear()
    seen.clear()
    wasOn = false
    setState('off')
  }

  async function open(whose: string): Promise<void> {
    setState('connecting')
    const isWanted = (): boolean => visitor === whose
    await firstScreen()
    const connect = await loadConnection(isWanted)
    if (connect === undefined || !isWanted()) return
    const proving = (proof = createProof((n) => reading.mark(isLiveQuery, n)))
    if (seeds) proving.seed(seeds)
    connection = connect(
      {
        state: setState,
        joined: proving.joined,
        left: proving.left,
        message: receive,
        itemJoined(item) {
          /* Changed before the circle was joined, and nobody has told. */
          reading.mark((query) => isOfItem(query, item), 1)
        },
      },
      CLOCK,
    )
    client.value = connection.client
    setItems()
  }

  const stopSession = watch(
    () => session.value,
    (store) => {
      /* Neither is an answer: nobody has signed out because of them. */
      if (store.isPending || isReadFailure(store)) return
      const next = visitorOf(store)
      if (next === visitor) return
      if (visitor !== undefined) {
        close()
        seeds = undefined
      }
      visitor = next
      if (next !== undefined) void open(next)
    },
    { immediate: true, flush: 'sync' },
  )
  const stopLife = watchLife(() => connection && { ...connection, isOn: () => state.value === 'on' }, CLOCK)

  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopSession()
      stopLife()
      visitor = undefined
      close()
      reading.stop()
      rereads = undefined
    })
  }
}

/** The positions that came with the first read of the page (`realtime.positions` on the server), as soon as they are here: without them the
 *  tab reads its screen once more after it has connected. */
export function seedRealtime(positions: RealtimePositions): void {
  if (!isBrowser) return
  seeds = { ...positions, ...seeds }
  proof?.seed(positions)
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
      openItems.set(current, (openItems.get(current) ?? 0) + 1)
      setItems()
      onCleanup(() => {
        const left = openItems.get(current)! - 1
        if (left > 0) openItems.set(current, left)
        else {
          openItems.delete(current)
          /* From now on nobody tells of the record: shown again, it is read again. */
          rereads?.expire((query) => isOfItem(query, current))
        }
        setItems()
      })
    },
    { immediate: true },
  )
}

/** For a quiet mark on the page; nothing has to be said when it is not `on`. */
export const useRealtimeState = (): Readonly<Ref<RealtimeState>> => shallowReadonly(state)

/** The client of the SDK, for channels of the project's own; another person and another session have another one. */
export const useRealtimeClient = (): Readonly<Ref<Centrifuge | undefined>> => shallowReadonly(client)

/** The server has closed the connection for good, or the person's circles are known to have changed: a new pass, and a new attempt if there
 *  is no connection. */
export const reviveRealtime = (): void => connection?.renew()
