/* LIVE MESSAGES IN THE TAB. A query names the tables it is made of (`meta: { live: ['claims'] }`), and is read again when they change; the
   page does nothing else. The connection is an improvement, never the only way: without it, or before it, every page works by its own
   rules, and none of its failures is told to the person. */

import { focusManager, onlineManager, type Query, useQueryClient } from '@tanstack/vue-query'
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
import { firstDrawn, firstScreen } from '../../deploy-guard/runtime/first-screen.client.ts'
import { isFields } from '../../errors/fields.ts'
import { createLogger } from '../../sentry/runtime/client-logger.ts'
import { type Days, daysOf } from '../days.ts'
import { nameOfPerson } from '../person.ts'
import { type Circle, type Position, REREAD_HEADER, STATE_HEADER } from '../protocol.ts'
import type { LabelsOf } from '../sums.ts'
import type { Way } from '../through.ts'
import type { RealtimePositions, Told } from '../types.ts'
import type { Connection, createConnection, Stream } from './connection.ts'
import { trustConnection } from './freshness.ts'
import { createKept } from './kept.ts'
import { isOverdue, type Life, type Phase, type Step, watchLife } from './life.ts'
import { followLists } from './lists.ts'
import { isLiveQuery, isLostWith, isMadeOf, isOfRow } from './live.ts'
import { createPlace } from './place.ts'
import { createProof, type Proof } from './proof.ts'
import { createPushes, type Pushes } from './pushes.ts'
import { CLOCK, createRereads, type Leaving, type Rereads } from './rereads.ts'
import { ringOnce } from './ring.ts'
import { state } from './state.ts'
import { sums } from './sums.ts'
import { watchUntil } from './until.ts'

export type { Changed, Live, RealtimePositions, Told } from '../types.ts'
export type { Step as RealtimeStep } from './life.ts'
export { type RealtimeState, useRealtimeState } from './state.ts'
export { useUnread } from './unread.ts'
export type { Position } from '../protocol.ts'

type QueryClient = ReturnType<typeof useQueryClient>

interface Handler<Data> {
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

/* The server sends what the common type of the topics says. */
type Listener = (data: never) => void

const logger = createLogger('realtime')

/* What a page waits for is the connection first: it says what has been missed. Longer than this the person does not wait. */
const PATIENCE_MS = 3000
/* A break that is over sooner is nobody's business. */
const BEHIND_MS = 3000
/* The code of the SDK did not come: a rollout, a lost network. */
const LOAD_AGAIN_MS = 30_000
const SEEN_MAX = 200
/* A message that has come alive is not older. */
const LONG_MS = 60_000
const WRONG_MS = 1000
const LONGEST_S = 3600
/* The session is read by an ordinary request, which waits in no line: a portal whose tabs have all lost something asks for 200 a second. */
const EACH_ASKS_MS = 5
const ASKED_MAX_MS = 10_000
const LOST_TOGETHER_MS = 3000
const STEPS_MAX = 100
/* A stream nobody has left does not keep a tab out of sight connected for longer. */
const STREAM_HOLDS_MS = 2 * 3_600_000
/* The page asks for its snapshot as often as it joins, and each joining is a command: Centrifugo closes a connection that sends ten a second. */
const MISSED_MS = { first: 1000, max: 30_000 }
/* So Centrifugo closes a connection (3010) whose circles it finds to lack something: after its engine was away, say. */
const LACKING = 'insufficient state'

/* One connection for a tab, whoever asks. Nothing of this is touched on the server, where it would be shared by all visitors. */
const isBrowser = typeof window !== 'undefined'
const steps: Step[] = []
const client = shallowRef<Centrifuge>()
const listeners = new Map<string, Set<Listener>>()
const openItems = new Map<string, number>()
const streams = new Map<string, Stream & { holdsUntil: number; isReady: boolean; left: (why: StreamEnd) => void }>()
/** From where the history could not be had, and how many times in a row. */
const misses = new Map<string, { since: Position; times: number }>()
let connection: Connection | undefined
let life: Life | undefined
let proof: Proof | undefined
/* Given with the first read, before the connection is there. */
let seeds: RealtimePositions | undefined
let rereads: Rereads | undefined
let pushes: Pushes | undefined
const kept = createKept()
/** The `fetch` of the page before it was wrapped. */
let plain: typeof fetch | undefined

const setItems = (): void => connection?.setItems(openItems.keys())
function setStreams(): void {
  connection?.setStreams(new Map([...streams].filter(([, { isReady }]) => isReady)))
  life?.held()
}

/** `undefined`: nobody. Another session of the same person has circles of its own. */
function visitorOf(store: SessionStore): string | undefined {
  const session: unknown = isFields(store.data) ? store.data.session : undefined
  return isSignedIn(store) && isFields(session) ? `${userOf(store)?.id ?? ''} ${String(session.id)}` : undefined
}

const REST = /(?:^|,)\s*rest;dur=(?<ms>[\d.]+)/u

/* A read caused by a mark waits for its turn on the server behind those of a person, and no cache may answer it. A read of a live query names
   the state it has and is answered with what has changed. How long to rest before the next one is said in any answer. */
function wrapFetch(): void {
  if (plain) return
  const { fetch: original } = globalThis
  plain = original
  async function sent(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const leaving = rereads?.leaving()
    if (!leaving) return original(input, init)
    const response = await read(leaving, input, init)
    const { ms } = REST.exec(response.headers.get('server-timing') ?? '')?.groups ?? {}
    if (ms !== undefined) leaving.setRest(Number(ms))
    return response
  }
  function read({ query, isCaused }: Leaving, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : undefined
    const { origin, href } = new URL(input instanceof Request ? input.url : input, location.href)
    if (origin !== location.origin) return original(input, init)
    const ask = (held?: string): Promise<Response> => {
      if (held === undefined && !isCaused) return original(input, init)
      const headers = new Headers(init?.headers ?? request?.headers)
      if (held !== undefined) headers.set(STATE_HEADER, held)
      if (!isCaused) return original(input, { ...init, headers })
      headers.set(REREAD_HEADER, '1')
      /* An answer that has not changed still comes as an empty 304. */
      return original(input, { ...init, headers, cache: 'no-cache' })
    }
    if (!isLiveQuery(query)) return ask()
    return kept.read(query, href, async (held) => {
      const answer = await ask(held)
      pushes?.answered(query, href, answer.headers)
      return answer
    })
  }
  globalThis.fetch = Object.assign(sent, original)
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/* What the machine of the life and the SDK say of the end of a connection, in the words of `connects`. A code of the server that is not
   here is its own business; an event of the browser is a return. */
const REASONS: Readonly<Record<string, LabelsOf<'connects'>[0]>> = {
  'transport closed': 'network',
  'no ping': 'silence',
  silence: 'silence',
  'no answer': 'silence',
  shutdown: 'rollout',
  'new pass': 'rights',
  ...Object.fromEntries(
    [
      'connect called',
      'visibilitychange',
      'pageshow',
      'resume',
      'focus',
      'online',
      'change',
      'pointerdown',
      'keydown',
      'late timer',
    ].map((why) => [why, 'return' as const]),
  ),
}
const isTransport = (why: string): why is LabelsOf<'connects'>[1] =>
  why === 'websocket' || why === 'http_stream' || why === 'sse'

/** How long ago it was committed. The clock of the tab may be wrong by minutes, so it is compared with that of the server by each pass; what
 *  comes out impossible all the same is a clock that has been put right since. */
function ageOf(at: unknown): number | undefined {
  const ahead = connection?.ahead()
  if (typeof at !== 'number' || ahead === undefined) return undefined
  const age = CLOCK.now() + ahead - at
  return age > -WRONG_MS && age < LONG_MS ? Math.max(0, age) : undefined
}

/* Safari does not tell when a tab is idle. */
const IDLE_MS = 200
const idle = (): Promise<unknown> =>
  new Promise<unknown>((resolve) => {
    if ('requestIdleCallback' in window) requestIdleCallback(resolve)
    else setTimeout(resolve, IDLE_MS)
  })

/** The page has all it has asked for, and the tab has nothing to do: what comes now takes nothing from the first screen. */
async function isAtRest(reading: Rereads): Promise<void> {
  await firstDrawn
  await reading.firstRead()
  do {
    /* oxlint-disable-next-line no-await-in-loop -- an answer may lead to the next question */
    await reading.underWay()
    /* oxlint-disable-next-line no-await-in-loop */
    await idle()
  } while (reading.underWay() !== undefined)
}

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

function note(next: Step): void {
  steps.push(next)
  if (steps.length > STEPS_MAX) steps.shift()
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
  ...[handlers, { url, headers } = {}]: [keyof RealtimeHandlers<Topics>] extends [never]
    ? [handlers?: Record<string, never>, options?: RealtimeClientOptions]
    : [handlers: RealtimeHandlers<Topics>, options?: RealtimeClientOptions]
): void {
  if (!isBrowser) return
  const { session } = currentAccess()
  const queries = useQueryClient()
  const applied = new Map<string, Partial<Handler<never>>>(Object.entries(handlers ?? {}))
  const reading = (rereads = createRereads(queries, CLOCK, judgeScreen))
  wrapFetch()
  const stopLists = followLists(queries, reading)
  pushes = createPushes({
    client: queries,
    connection: () => connection,
    kept,
    rereads: reading,
    ask(address, init) {
      const all = new Headers(headers?.())
      for (const [name, value] of new Headers(init.headers)) all.set(name, value)
      return plain!(address, { ...init, headers: all })
    },
    clock: CLOCK,
  })
  const stopUntil = watchUntil(queries, reading, CLOCK, () => connection?.ahead())

  let visitor: string | undefined
  /** Who he is and what he may, in a word. */
  let person: string | undefined
  /** When a pass has said it last. */
  let saidAt = 0
  let phase: Phase | undefined
  let patience: ReturnType<typeof setTimeout> | undefined
  let grace: ReturnType<typeof setTimeout> | undefined
  let behindSince: number | undefined
  let wasLive = false
  let dialedFor = ''
  /** When the connection was renewed because the former one lacked something: it has got all of it, or has said that it cannot. */
  let mendedAt: number | undefined

  const settle = trustConnection(queries, {
    isSure(query) {
      const from = proof?.provenFrom()
      return (
        phase === 'live' &&
        connection !== undefined &&
        from !== undefined &&
        !query.state.isInvalidated &&
        (reading.startedAt(query) ?? 0) >= from &&
        !isOverdue(connection.heardAt(), CLOCK.now())
      )
    },
    isComing: () => patience !== undefined,
    /* A tab out of sight reads when it is shown, whatever has become of its connection meanwhile. */
    isReturning() {
      if (wasLive && phase === 'dialing') awaitConnection()
      const isLater = wasLive && phase !== 'closed' && document.visibilityState === 'hidden'
      return isLater || patience !== undefined
    },
  })

  /** What it brings goes first, or the same would be read twice. */
  function awaitConnection(): void {
    clearTimeout(patience)
    reading.hold(true)
    patience = setTimeout(() => {
      patience = undefined
      reading.hold(false)
      settle()
    }, PATIENCE_MS)
  }

  function judgeScreen(): void {
    if (!wasLive) return
    if (phase === 'parked') {
      /* Nobody looks. Whoever comes back waits for the connection as after any break. */
      clearTimeout(grace)
      grace = undefined
      return
    }
    if (phase === 'live' && proof?.provenFrom() !== undefined && !reading.isBehind()) {
      clearTimeout(grace)
      grace = undefined
      if (state.value.is === 'behind' && behindSince !== undefined) {
        sums.observe('behind', Math.min(LONGEST_S, Math.max(0, CLOCK.now() - behindSince) / 1000))
      }
      behindSince = undefined
      if (state.value.is !== 'live') state.value = { is: 'live' }
      return
    }
    const since = (behindSince ??= phase === 'live' ? CLOCK.now() : (connection?.heardAt() ?? CLOCK.now()))
    if (state.value.is !== 'behind') grace ??= setTimeout(() => (state.value = { is: 'behind', since }), BEHIND_MS)
  }

  function step(next: Step): void {
    note(next)
    if (next.phase === 'dialing') dialedFor = next.why
    else if (next.phase === 'live' && phase === 'dialing' && isTransport(next.why)) {
      sums.count('connects', 1, wasLive ? (REASONS[dialedFor] ?? 'server') : 'first', next.why)
      mendedAt = dialedFor === LACKING ? CLOCK.now() : undefined
    }
    phase = next.phase
    if (phase !== 'live') pushes?.clear()
    clearTimeout(patience)
    patience = undefined
    if (wasLive && (phase === 'dialing' || phase === 'checking')) awaitConnection()
    else {
      reading.hold(false)
      /* What was missed comes with the connection, in the same task: read before it, the same would be read twice. */
      queueMicrotask(() => {
        /* The library learns of a lost network by a read that has failed, and of its return only by an event. */
        if (phase === 'live') onlineManager.setOnline(true)
        if (phase !== 'parked') settle()
      })
    }
    if (phase === 'live') wasLive = true
    queueMicrotask(judgeScreen)
  }

  /** Everything live on the screen. `isAtOnce`: no query rests. */
  function readAll(isAtOnce = false): void {
    pushes?.clear()
    reading.mark(isLiveQuery, { isLoss: true, isAtOnce })
    judgeScreen()
  }

  /* The session is no query and names no table: whatever was missed may have been of the person himself. Asked for past the cookie of Better
     Auth, which keeps it as it was minutes ago. `amongMs`: many tabs have come to it at one moment, and ask within so long. */
  let asking: ReturnType<typeof setTimeout> | undefined
  function askWho(amongMs = 0): void {
    asking ??= setTimeout(() => {
      asking = undefined
      void session.value.refetch({ query: { disableCookieCache: true } })
    }, Math.random() * amongMs)
  }

  const strange = new Set<Circle>()
  /** The circles of a connection are joined one after another, and what was missed comes in between: only later it is known where the tab is
   *  not. */
  function wayOf(circle: Circle, isMissed: boolean, days: Days | undefined): Way {
    return {
      circle,
      days,
      isIn(named) {
        const isIn = proof?.isIn(named) === true
        if (!isIn && !isMissed && !strange.has(named)) {
          strange.add(named)
          logger.warn(
            `live names ${named}, and the person is not in it: the query is read again for any row of the table`,
          )
        }
        return isIn
      },
    }
  }

  const seen = new Set<string>()
  function receive(circle: Circle, frame: unknown, offset: number | undefined, isMissed: boolean): void {
    if (!isFields(frame) || typeof frame.t !== 'string') return
    const { t: topic, d: data, i: id } = frame
    proof?.heard(circle, offset)
    if (topic === '@pass') {
      pushes?.clear()
      /* One that was missed may be older than the pass the tab has come back with, which has said who he is. */
      if (!isMissed || saidAt < connection!.triedAt()) askWho()
    }
    const way = wayOf(circle, isMissed, isFields(data) ? daysOf(data) : undefined)
    const age = isMissed ? undefined : ageOf(frame.s)
    if (age !== undefined) sums.observe('fresh', age / 1000, 'heard')
    if (topic === '@resync') {
      const mended = mendedAt === undefined ? -1 : CLOCK.now() - mendedAt
      if (typeof frame.within === 'number' && mended >= 0 && mended <= frame.within) return
      sums.count('losses', 1, 'told')
      pushes?.clear()
      reading.mark((query) => isLostWith(query, way), { isLoss: true })
      judgeScreen()
      askWho(typeof frame.n === 'number' ? Math.min(frame.n * EACH_ASKS_MS, ASKED_MAX_MS) : 0)
      connection?.rejoinStreams()
      return
    }
    const ids = idsOf(data)
    const handler = applied.get(topic)
    if (typeof id === 'string') {
      if (seen.has(id)) {
        /* Through another circle: a query that names this one has not been concerned until now. */
        if (!handler) reading.mark((query) => isMadeOf(query, topic, ids, way))
        return
      }
      seen.add(id)
      if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value!)
    }
    if (handler) {
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server sends what the common type of the topics says */
      attempt(topic, () => handler.apply?.(queries, data as never))
      const { ring } = handler
      if (ring) {
        /* Of the message, not of the tab. The circle of an open record keeps no numbers. */
        const name =
          typeof id === 'string' ? id : offset && `${circle} ${proof?.epochOf(circle) ?? ''} ${String(offset)}`
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
        const sound = (): void => attempt(topic, () => ring(data as never))
        if (name) void ringOnce(name, life?.isFirst() ?? true, sound)
        else sound()
      }
      /* An answer that left the server before the message would put the former data over it, through whatever circle it has come. */
      reading.mark((query) => query.state.fetchStatus !== 'idle' && isMadeOf(query, topic))
      sums.count('marks', 1, 'applied')
    } else {
      const at = isFields(data) ? data.at : undefined
      sums.count(
        'marks',
        1,
        reading.mark((query) => isMadeOf(query, topic, ids, way) && pushes?.hasSeen(query, topic, at) !== true, {
          age,
          isPushed: (query) => pushes?.isAwaited(query, topic, at) === true,
        }),
      )
    }
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
    for (const listener of listeners.get(topic) ?? []) attempt(topic, () => listener(data as never))
  }

  function close(): void {
    note({ at: CLOCK.now(), phase: 'closed', why: 'nobody' })
    pushes?.clear()
    life?.stop()
    connection?.close()
    proof?.stop()
    for (const timer of [patience, grace, asking]) clearTimeout(timer)
    life = connection = proof = client.value = patience = grace = asking = phase = behindSince = undefined
    wasLive = false
    state.value = { is: 'off' }
    reading.clear()
    reading.hold(false)
    settle()
    seen.clear()
    const left = [...streams.values()]
    streams.clear()
    misses.clear()
    for (const stream of left) stream.left('closed')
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
    await Promise.race([firstScreen(), isAtRest(reading)])
    /* A page that cannot read has no use for messages about what to read. */
    await reading.firstRead()
    const connect = await loadConnection(isWanted)
    if (connect === undefined || !isWanted()) return
    const proving = (proof = createProof(
      {
        lost(what) {
          readAll(what === 'left')
          /* A pass says who the person is, and a circle is taken away with a word of its own. */
          if (what === 'history' && saidAt < connection!.triedAt()) askWho(LOST_TOGETHER_MS)
        },
        judged: judgeScreen,
        underWay: () => reading.underWay(),
      },
      CLOCK,
    ))
    if (seeds) proving.seed(seeds)
    const living = (life = watchLife(
      () => connection,
      {
        step,
        back(why) {
          reading.back()
          /* The library knows of a return by `visibilitychange` alone. */
          if (why !== 'visibilitychange') focusManager.onFocus()
        },
      },
      CLOCK,
      (events) => createPlace(`nuxt-stack:realtime:${whose}`, events),
      () => Math.max(0, ...Array.from(streams.values(), ({ holdsUntil }) => holdsUntil)),
    ))
    connection = connect(
      {
        turned: living.turned,
        passed(who) {
          saidAt = CLOCK.now()
          const user = userOf(session.value)
          if (user && nameOfPerson(user) !== who) askWho()
        },
        heard: living.heard,
        joined: proving.joined,
        left: proving.left,
        message: receive,
        itemJoined(item) {
          /* Changed before the circle was joined, and nobody has told. */
          reading.mark((query) => isOfItem(query, item))
        },
      },
      CLOCK,
      { url, headers },
    )
    client.value = connection.client
    setItems()
    setStreams()
  }

  /* Nobody will tell this tab of what its own person has just written. */
  const stopWrites = queries.getMutationCache().subscribe((event) => {
    const isWritten = event.type === 'updated' && event.action.type === 'success'
    if (isWritten && visitor !== undefined && phase !== 'live') readAll(true)
  })

  const stopSession = watch(
    () => session.value,
    (store) => {
      /* Neither is an answer: nobody has signed out because of them. */
      if (store.isPending || isReadFailure(store)) return
      const next = visitorOf(store)
      const user = userOf(store)
      const former = person
      person = next !== undefined && user ? nameOfPerson(user) : undefined
      if (next === visitor) {
        /* His rights stand behind every answer, and no query can name them. A rest is for changes of others, not for who he is. */
        if (person !== former) readAll(true)
        return
      }
      if (visitor !== undefined) {
        close()
        seeds = undefined
      }
      visitor = next
      if (next !== undefined) void open(next)
    },
    { immediate: true, flush: 'sync' },
  )

  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopSession()
      stopWrites()
      stopLists()
      visitor = undefined
      close()
      pushes?.stop()
      stopUntil()
      reading.stop()
      rereads = pushes = undefined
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

/** `refused`: `getToken` has given none, or the server has taken the tab off. `off`: Centrifugo has no streams yet: go by the snapshot. `taken`: the same stream was joined again in this tab. `closed`:
 *  another person, or nobody. */
export type StreamEnd = 'refused' | 'off' | 'taken' | 'closed'

export interface StreamHandlers<Data extends object> {
  /** Where the snapshot stands that the page shows; `{ offset: 0, epoch: '' }` is before the first frame. */
  since: Position
  /** `token` of `realtime.streamPass`, from an endpoint of the portal that asks for the right. Asked for at the start and again when it is used
   *  up. `undefined`: no right, or the answer is over. An error: asked again later. */
  getToken: () => Promise<string | undefined>
  /** At the start and after each break, before the frames that were missed. `recovered: false`: what was missed cannot be had any more, and
   *  the frames go on after `position`: the page reads its snapshot and joins again from there. Joined again and again from the same place,
   *  it waits for the next time, up to half a minute. */
  joined?: (how: { recovered: boolean; position: Position }) => void
  /** In order, each once. */
  frame: (data: Data, offset: number) => void
  left?: (why: StreamEnd) => void
}

/**
 * The frames of `realtime.stream(id, …)`, over the connection of the tab, as soon as there is one. While the stream is joined the tab keeps
 * the connection out of sight too, for two hours at most. Returns how to leave.
 */
export function joinStream<Data extends object>(id: string, handlers: StreamHandlers<Data>): () => void {
  if (!isBrowser) return () => {}
  const { since, getToken, joined, frame, left } = handlers
  const former = streams.get(id)
  const missed = misses.get(id)
  const times = missed?.since.offset === since.offset && missed.since.epoch === since.epoch ? missed.times : 0
  let isFirst = true
  const own = {
    since,
    getToken,
    holdsUntil: CLOCK.now() + STREAM_HOLDS_MS,
    isReady: times < 2,
    joined(how: Parameters<Stream['joined']>[0]) {
      if (how.recovered) misses.delete(id)
      else if (isFirst) misses.set(id, { since, times: times + 1 })
      isFirst = false
      attempt(id, () => joined?.(how))
    },
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the portal has sent it */
    frame: (data: unknown, offset: number) => attempt(id, () => frame(data as Data, offset)),
    left: (why: StreamEnd) => attempt(id, () => left?.(why)),
    ended(why: StreamEnd) {
      leave()
      own.left(why)
    },
  }
  function leave(): void {
    if (streams.get(id) !== own) return
    streams.delete(id)
    setStreams()
  }
  streams.set(id, own)
  setStreams()
  if (!own.isReady) {
    const pause = Math.min(MISSED_MS.first * 2 ** (times - 2), MISSED_MS.max)
    setTimeout(() => {
      own.isReady = true
      setStreams()
    }, pause)
  }
  former?.left('taken')
  return leave
}

/** The last steps of the connection, for tests and for a look into a tab that misbehaves. */
export const realtimeSteps = (): readonly Step[] => steps

/** The client of the SDK, for channels of the project's own; another person and another session have another one. */
export const useRealtimeClient = (): Readonly<Ref<Centrifuge | undefined>> => shallowReadonly(client)

/** The server has closed the connection for good, or the person's circles are known to have changed: a new pass, and a new attempt if there
 *  is no connection. */
export const reviveRealtime = (): void => connection?.renew()
