/* THE MACHINERY OF LIVE MESSAGES: what is read again after a message, what was missed, how long the connection lives. It comes in one file with
   the SDK (`./connection.ts`), for a signed-in person and after the first screen; `./index.ts` starts it and hands over what has happened before.

   The connection is an improvement, never the only way: without it, or before it, every page works by its own rules, and none of its failures is
   told to the person. */

import { focusManager, onlineManager, type Query, type QueryClient } from '@tanstack/vue-query'
import type { Ref } from 'vue'

import { type SessionStore, userOf } from '../../access/client/store.ts'
import { isFields } from '../../errors/fields.ts'
import { createLogger } from '../../sentry/runtime/client-logger.ts'
import { type Days, daysOf } from '../days.ts'
import { STATE_HEADER } from '../headers.ts'
import { nameOfPerson } from '../person.ts'
import { type Circle, type Position, REREAD_HEADER } from '../protocol.ts'
import type { LabelsOf } from '../sums.ts'
import type { Way } from '../through.ts'
import type { RealtimePositions } from '../types.ts'
import { type Connection, createConnection, type Stream } from './connection.ts'
import { early, type EarlyRead, isRead } from './early.ts'
import { trustConnection } from './freshness.ts'
import type { Handler, RealtimeClientOptions } from './index.ts'
import { isLiveQuery } from './is-live.ts'
import type { StreamEnd, StreamHandlers } from './join-stream.ts'
import { createKept } from './kept.ts'
import { isOverdue, type Life, type Phase, type Step, watchLife } from './life.ts'
import { followLists } from './lists.ts'
import { isLostWith, isMadeOf, isOfRow } from './live.ts'
import { createPlace } from './place.ts'
import { createProof, type Proof } from './proof.ts'
import { createPushes } from './pushes.ts'
import { CLOCK, createRereads, type Leaving } from './rereads.ts'
import { underWay, wait } from './rest.ts'
import { ringOnce } from './ring.ts'
import { OFF, state } from './state.ts'
import { sums } from './sums.ts'
import { client, listeners, openItems, steps, tab } from './tab.ts'
import { watchUntil } from './until.ts'

const logger = createLogger('realtime')

/* What a page waits for is the connection first: it says what has been missed. Longer than this the person does not wait. */
const PATIENCE_MS = 3000
/* A break that is over sooner is nobody's business. */
const BEHIND_MS = 3000
/* No connection by then: a page that opens is not told from one that has none any more. */
const STARTING_MS = 10_000
const SEEN_MAX = 200
/* A message that has come alive is not older. */
const LONG_MS = 60_000
const WRONG_MS = 1000
const LONGEST_S = 3600
/* The session is read by an ordinary request, which waits in no line: a portal whose tabs have all lost something asks for 200 a second. */
const EACH_ASKS_MS = 5
const ASKED_MAX_MS = 10_000
const LOST_TOGETHER_MS = 3000
const DOUBT_MS = 2000
const STEPS_MAX = 100
/* A stream nobody has left does not keep a tab out of sight connected for longer. */
const STREAM_HOLDS_MS = 2 * 3_600_000
/* The page asks for its snapshot as often as it joins, and each joining is a command: Centrifugo closes a connection that sends ten a second. */
const MISSED_MS = { first: 1000, max: 30_000 }
/* So Centrifugo closes a connection (3010) whose circles it finds to lack something: after its engine was away, say. */
const LACKING = 'insufficient state'

const REST = /(?:^|,)\s*rest;dur=(?<ms>[\d.]+)/u

function noteRest({ setRest }: Leaving, answer: Response): void {
  const { ms } = REST.exec(answer.headers.get('server-timing') ?? '')?.groups ?? {}
  if (ms !== undefined) setRest(Number(ms))
}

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

export interface MachineOptions extends RealtimeClientOptions {
  queries: QueryClient
  session: Readonly<Ref<SessionStore>>
  /** By topic, what the project does with a `Told`. */
  handlers: ReadonlyMap<string, Partial<Handler<never>>>
  /** The `fetch` of the page before it was wrapped. */
  plain: typeof fetch
}

export interface Machine {
  /** Stands under the `fetch` of the page. */
  send: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  open: (whose: string) => void
  close: () => void
  /** Everything live on the screen, at once: the person is another one, or his rights are. */
  readAll: () => void
  /** The person of this tab has just written something. */
  wrote: () => void
  /** `openItems` is another one. */
  setItems: () => void
  seed: (positions: RealtimePositions) => void
  /** Returns how to leave. */
  join: <Data extends object>(id: string, handlers: StreamHandlers<Data>) => () => void
  renew: () => void
  stop: () => void
}

export function startMachine({ queries, session, handlers, plain, url, headers }: MachineOptions): Machine {
  let connection: Connection | undefined
  let proof: Proof | undefined
  const streams = new Map<string, Stream & { holdsUntil: number; isReady: boolean; left: (why: StreamEnd) => void }>()
  /** From where the history could not be had, and how many times in a row. */
  const misses = new Map<string, { since: Position; times: number }>()
  const kept = createKept()
  const reading = createRereads(queries, CLOCK, judgeScreen)
  const pushes = createPushes({
    client: queries,
    connection: () => connection,
    kept,
    rereads: reading,
    ask(address, init) {
      const all = new Headers(headers?.())
      for (const [name, value] of new Headers(init.headers)) all.set(name, value)
      return plain(address, { ...init, headers: all })
    },
    clock: CLOCK,
  })

  /** How long ago it was committed. The clock of the tab may be wrong by minutes, so it is compared with that of the server by each pass; what
   *  comes out impossible all the same is a clock that has been put right since. */
  function ageOf(at: unknown): number | undefined {
    const ahead = connection?.ahead()
    if (typeof at !== 'number' || ahead === undefined) return undefined
    const age = CLOCK.now() + ahead - at
    return age > -WRONG_MS && age < LONG_MS ? Math.max(0, age) : undefined
  }

  /* A read caused by a mark waits for its turn on the server behind those of a person, and no cache may answer it. A read of a live query
     names the state it has and is answered with what has changed. How long to rest before the next one is said in any answer. */
  async function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const leaving = reading.leaving()
    if (!leaving || !isRead(input, init)) return plain(input, init)
    const { query, isCaused } = leaving
    const { origin, href } = new URL(input instanceof Request ? input.url : input, location.href)
    const ask = (held?: string): Promise<Response> => {
      if (origin !== location.origin || (held === undefined && !isCaused)) return plain(input, init)
      const all = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      if (held !== undefined) all.set(STATE_HEADER, held)
      if (!isCaused) return plain(input, { ...init, headers: all })
      all.set(REREAD_HEADER, '1')
      /* An answer that has not changed still comes as an empty 304. */
      return plain(input, { ...init, headers: all, cache: 'no-cache' })
    }
    const isKept = origin === location.origin && isLiveQuery(query)
    const answer = await (isKept
      ? kept.read(query, href, async (held) => {
          const sent = await ask(held)
          pushes.answered(query, href, sent.headers)
          return sent
        })
      : ask())
    noteRest(leaving, answer)
    return answer
  }

  /** What was read before, or is being read now. */
  function takeOver(query: Query, read: EarlyRead): void {
    const own = reading.takeOver(query, read)
    const take: NonNullable<EarlyRead['answer']> = ([address, answer]) => {
      noteRest(own, answer)
      pushes.answered(query, address, answer.headers)
      void kept.take(query, address, answer)
    }
    for (const answer of read.answers) take(answer)
    read.answer = take
  }
  for (const query of queries.getQueryCache().getAll()) {
    const read = early.get(query)
    if (read) takeOver(query, read)
  }
  const stopLists = followLists(queries, { goesOn: reading.goesOn, takeOver })
  const stopUntil = watchUntil(queries, reading, CLOCK, () => connection?.ahead())

  /** When a pass has said it last. */
  let saidAt = 0
  let life: Life | undefined
  let phase: Phase | undefined
  let patience: ReturnType<typeof setTimeout> | undefined
  let grace: ReturnType<typeof setTimeout> | undefined
  let starting: ReturnType<typeof setTimeout> | undefined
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
    if (phase !== 'live') pushes.clear()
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
    else if (phase === 'closed' && !wasLive) state.value = OFF
    queueMicrotask(judgeScreen)
  }

  /** Everything live on the screen. `isAtOnce`: no query rests. */
  function readAll(isAtOnce = false): void {
    pushes.clear()
    reading.mark(isLiveQuery, { isLoss: true, isAtOnce })
    judgeScreen()
  }

  /* The session is no query and names no table: whatever was missed may have been of the person himself. Asked for past the cookie of Better
     Auth, which keeps it as it was minutes ago. `amongMs`: many tabs have come to it at one moment, and ask within so long. */
  let asking: ReturnType<typeof setTimeout> | undefined
  let doubting: ReturnType<typeof setTimeout> | undefined
  /** Ends with the last question, whatever became of it. */
  let asked: Promise<unknown> = Promise.resolve()
  /** What the last pass has said. */
  let known: string | undefined
  function askWho(amongMs = 0): void {
    asking ??= setTimeout(() => {
      asking = undefined
      asked = Promise.allSettled([session.value.refetch({ query: { disableCookieCache: true } })])
    }, Math.random() * amongMs)
  }

  /** The person as the server has read him for a pass. One question about him may be on its way already, and answer it. */
  async function meet(who: string, own: Proof): Promise<void> {
    saidAt = CLOCK.now()
    known = who
    await Promise.race([asked, wait(ASKED_MAX_MS)])
    const user = userOf(session.value)
    if (user && proof === own && known === who && nameOfPerson(user) !== who) askWho()
  }

  /** No pass for whom the page still takes for signed in, and no circle of his will ever tell him: blocked while the tab was asking, say. The
   *  second question is for a server that blocks first and ends the sessions a moment later. */
  function doubt(): void {
    clearTimeout(doubting)
    askWho()
    doubting = setTimeout(askWho, DOUBT_MS)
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
      pushes.clear()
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
      pushes.clear()
      reading.mark((query) => isLostWith(query, way), { isLoss: true })
      judgeScreen()
      askWho(typeof frame.n === 'number' ? Math.min(frame.n * EACH_ASKS_MS, ASKED_MAX_MS) : 0)
      connection?.rejoinStreams()
      return
    }
    const ids = idsOf(data)
    const handler = handlers.get(topic)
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
        reading.mark((query) => isMadeOf(query, topic, ids, way) && !pushes.hasSeen(query, topic, at), {
          age,
          isPushed: (query) => pushes.isAwaited(query, topic, at),
        }),
      )
    }
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
    for (const listener of listeners.get(topic) ?? []) attempt(topic, () => listener(data as never))
  }

  function close(): void {
    note({ at: CLOCK.now(), phase: 'closed', why: 'nobody' })
    pushes.clear()
    life?.stop()
    connection?.close()
    proof?.stop()
    for (const timer of [patience, grace, asking, doubting, starting]) clearTimeout(timer)
    life =
      connection =
      proof =
      client.value =
      patience =
      grace =
      asking =
      doubting =
      starting =
      phase =
      behindSince =
        undefined
    wasLive = false
    state.value = OFF
    reading.clear()
    reading.hold(false)
    settle()
    seen.clear()
    const left = [...streams.values()]
    streams.clear()
    misses.clear()
    for (const stream of left) stream.left('closed')
  }

  function setItems(): void {
    for (const [item, count] of openItems) {
      if (count > 0) continue
      openItems.delete(item)
      /* From now on nobody tells of the record: shown again, it is read again. */
      reading.expire((query) => isOfItem(query, item))
    }
    connection?.setItems(openItems.keys())
  }
  setItems()

  function setStreams(): void {
    connection?.setStreams(new Map([...streams].filter(([, { isReady }]) => isReady)))
    life?.held()
  }

  function join<Data extends object>(
    id: string,
    { since, getToken, joined, frame, left }: StreamHandlers<Data>,
  ): () => void {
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

  tab.streams?.start({ join })

  function open(whose: string): void {
    starting = setTimeout(() => {
      if (!wasLive) state.value = OFF
    }, STARTING_MS)
    const proving = (proof = createProof(
      {
        lost(what) {
          readAll(what === 'left')
          /* A pass says who the person is, and a circle is taken away with a word of its own. */
          if (what === 'history' && saidAt < connection!.triedAt()) askWho(LOST_TOGETHER_MS)
        },
        judged: judgeScreen,
        underWay() {
          const reads = underWay(queries.getQueryCache())
          return reads.length > 0 ? Promise.allSettled(reads) : undefined
        },
      },
      CLOCK,
    ))
    if (tab.seeds) proving.seed(tab.seeds)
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
    connection = createConnection(
      {
        turned: living.turned,
        refused: doubt,
        passed: (who) => void meet(who, proving),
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

  return {
    send,
    open,
    close,
    readAll: () => readAll(true),
    wrote() {
      /* Nobody will tell this tab of what its own person has just written. */
      if (phase !== 'live') readAll(true)
    },
    setItems,
    seed: (positions) => proof?.seed(positions),
    join,
    renew: () => connection?.renew(),
    stop() {
      close()
      stopLists()
      pushes.stop()
      stopUntil()
      reading.stop()
    },
  }
}
