/* THE CONNECTION to Centrifugo, and the pass for it. This file alone brings the SDK, so it is loaded on its own, after the first screen.

   An exception in a handler of an event stops the SDK for good, so every one of them is guarded. */

import {
  Centrifuge,
  disconnectedCodes,
  type Options,
  State,
  type SubscribedContext,
  type Subscription,
  UnauthorizedError,
} from 'centrifuge'

import { isFields } from '../../errors/fields.ts'
import { describeFailure, timeoutSignal } from '../../errors/index.ts'
import { rememberSaid } from '../../errors/said.ts'
import { createLogger } from '../../sentry/runtime/client-logger.ts'
import {
  channelOf,
  type Circle,
  circleOf,
  type Position,
  type RealtimeItemPass,
  type RealtimePass,
  REPORT_HEADER,
} from '../protocol.ts'
import type { Joined } from './proof.ts'
import { createReport } from './report.ts'
import type { Clock } from './rereads.ts'

const logger = createLogger('realtime')

const RECONNECT_MS = { min: 1000, max: 30_000 }
/* On a slow phone: the name, TLS, the handshake and the first answer with all that was missed. */
const CONNECT_MS = 20_000
/* A live server answers in one round trip; a slow link is known by how long it took to connect. */
const PROBE_MS = { min: 5000, max: 15_000 }
const PASS_MS = 10_000
/* A clock compared over a slower way than this says nothing about a message. */
const COMPARED_MS = 2000
/* In its last part a pass would expire on the way. */
const USABLE = 0.95
/* Circles taken away during a break are told by the history of the person's own circle, five minutes of it (`../gate/centrifugo.json`). A pass
   from before a longer break could lead back into them. Less by a ping and a slow handshake. */
const TOLD_MS = 4.5 * 60_000
/* A word of changed rights that comes right behind the connection: it was opened with the former pass, and the server may have moved the person
   before he was in all his circles. Then nothing follows the word: neither another circle nor the end of the connection. */
const YOUNG_MS = 250
const FOLLOWS_MS = 1000
/* No first frame within 5 s of the handshake: the page was put to sleep in between. A time-out of ours, not a decision of the server. */
const STALE = 3502
/* The answer of a Centrifugo whose settings have no such kind of a channel. */
const UNKNOWN_CHANNEL = 102
const OURS: number = disconnectedCodes.disconnectCalled
const NO_SESSION: number = disconnectedCodes.unauthorized

export interface ConnectionEvents {
  /** The server gives this person no pass: signed out, or blocked, and the tab may not know of it. */
  refused: () => void
  turned: (state: 'on' | 'connecting' | 'off', why: string) => void
  /** Anything has come from the server, a ping included. */
  heard: () => void
  joined: (circle: Circle, how: Joined) => void
  left: (circle: Circle) => void
  /** `kind/id`: the circle of an open record, joined or joined again. It keeps no history. */
  itemJoined: (item: string) => void
  /** A pass was given, to the person of this name (`../person.ts`). */
  passed: (who: string) => void
  /** `isMissed`: it was published while the tab was away. */
  message: (circle: Circle, frame: unknown, offset: number | undefined, isMissed: boolean) => void
}

/** A stream the tab has joined, or will when the connection is there. */
export interface Stream {
  /** The frames after this one. */
  since: Position
  getToken: () => Promise<string | undefined>
  joined: (how: { recovered: boolean; position: Position }) => void
  frame: (data: unknown, offset: number) => void
  /** `refused`: no pass was given, or the server has taken the tab off. `off`: Centrifugo knows no streams. */
  ended: (why: 'refused' | 'off') => void
}

export interface Connection {
  client: Centrifuge
  /** The circles of open records, all of them. */
  setItems: (items: Iterable<string>) => void
  /** By their names, all of them; another object under the same name is another joining. */
  setStreams: (streams: ReadonlyMap<string, Stream>) => void
  /** Joins each of them anew after the last frame it has got: a frame may have reached the history and no socket. */
  rejoinStreams: () => void
  /** Joins the channel of a query, `~query/…`, with the pass of `passOf`, which is asked again before the time is over. Returns how to leave;
   *  `undefined`: there is no connection. */
  watch: (
    item: string,
    on: {
      passOf: () => Promise<string | undefined>
      joined: () => void
      left: () => void
      message: (frame: unknown) => void
    },
  ) => (() => void) | undefined
  /** The present attempt or connection is given up for a new one, now. Nothing when it is closed for good. */
  restart: () => void
  /** The pass in hand is not used any more: a live connection stays, everything else starts at once with a new one. */
  renew: () => void
  /** Closed until `resume`, which comes with a new pass: nothing was heard meanwhile of the circles. What is closed for good stays so. */
  pause: () => void
  resume: () => void
  /** Another try after a close for good; none where there is no session or no gate. */
  revive: () => void
  /** Asks the server for a sign of life. Returns how long to wait for it. */
  probe: () => number
  /** When the server was last heard, a ping included. */
  heardAt: () => number
  /** When the last attempt began. */
  triedAt: () => number
  /** How far the clock of the server is ahead of ours, give or take a half of the way there and back; `undefined`: not known. */
  ahead: () => number | undefined
  close: () => void
}

type Request = <T>(
  url: string,
  options: { method?: 'POST'; body?: object; headers: Headers; signal: AbortSignal },
) => Promise<T>
/* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
const request: Request = (url, options) => (Reflect.get(globalThis, '$fetch') as Request)(url, options)

async function ask<Pass extends RealtimePass>(
  path: string,
  {
    item,
    report,
    headers: own,
    refused,
  }: { item?: string; report?: string; headers?: () => HeadersInit; refused?: () => void },
): Promise<Pass> {
  try {
    const headers = new Headers(own?.())
    if (report) headers.set(REPORT_HEADER, report)
    const pass = await request<Pass | undefined>(`/api/realtime/${path}`, {
      ...(item !== undefined && { method: 'POST', body: { item } }),
      headers,
      signal: timeoutSignal(PASS_MS),
    })
    if (isFields(pass) && typeof pass.token === 'string') return pass
    /* The Wi-Fi of a hotel answers everything with a page of its own. The server has not spoken: asked again. */
    if (pass !== undefined) throw new TypeError('the answer is no pass')
  } catch (error) {
    /* It is the tab that has asked, not the person: `watchSession` must not speak of it. */
    rememberSaid(error)
    const { status } = describeFailure(error)
    if (status !== 401 && status !== 403) throw error
    refused?.()
  }
  /* No session, no right or no gate at all: the SDK stops asking. */
  throw new UnauthorizedError('')
}

const howJoined = ({ streamPosition, wasRecovering, recovered }: SubscribedContext): Joined => ({
  position: streamPosition,
  wasRecovering,
  recovered,
})

/* Pings are not among the events of the SDK, and only they tell a silent connection from a dead one. */
function listening(heard: () => void): Partial<Options> {
  return {
    websocket: class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', heard)
      }
    },
    eventsource: class extends EventSource {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        this.addEventListener('message', heard)
      }
    },
    async fetch(...args: Parameters<typeof fetch>) {
      const response = await fetch(...args)
      /* The answer to a pong, which goes by a request of its own. From the network Chromium gives it a body, and no `Response` with this status may
         be made with one. */
      if (!response.body || response.status === 204) return response
      const heed = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          heard()
          controller.enqueue(chunk)
        },
      })
      return new Response(response.body.pipeThrough(heed), response)
    },
  }
}

const guarded =
  <Context>(work: (context: Context) => void) =>
  (context: Context): void => {
    try {
      work(context)
    } catch (error) {
      logger.error('a message was not taken', error)
    }
  }

/* A code is told once: `renew` may bring the same refusal again and again. */
const told = new Set<number>()

export function createConnection(
  events: ConnectionEvents,
  { now }: Pick<Clock, 'now'>,
  { url = globalThis.location.origin, headers }: { url?: string; headers?: () => HeadersInit } = {},
): Connection {
  const http = `${url}/connection`

  /* THE PASS. The SDK learns that its pass has expired only from a refusal, and its timer of renewal stands still while the computer
     sleeps, so before EVERY attempt (`getData` is asked then) the pass is looked at by the wall clock. It is never taken from the SDK
     by `setToken('')`: an attempt under way would go out without any pass, and the refusal to that is for good (3501). */
  let pass: { token: string; askedAt: number; spentAt: number; positions?: RealtimePass['positions'] } = {
    token: '',
    askedAt: 0,
    spentAt: 0,
  }
  let asked = 0
  let ahead: number | undefined
  const reporting = createReport()
  async function issue(): Promise<string> {
    asked += 1
    const own = asked
    const report = reporting.take()
    const askedAt = now()
    const answer = await ask<RealtimePass>('token', { report, headers, refused: events.refused }).catch(
      (error: unknown) => {
        reporting.putBack(report)
        throw error
      },
    )
    const { token, seconds, who, positions } = answer
    if (who !== undefined) events.passed(who)
    if (answer.now !== undefined && answer.took !== undefined) {
      const way = now() - askedAt - answer.took
      ahead = way >= 0 && way < COMPARED_MS ? answer.now + way / 2 - now() : undefined
    }
    /* An answer that has been overtaken, or was given before the pass was dropped. */
    if (own === asked) pass = { token, askedAt, spentAt: now() + seconds * 1000 * USABLE, positions }
    return token
  }
  function dropPass(): void {
    asked += 1
    pass.spentAt = 0
  }

  let heardAt = now()
  let triedAt = now()
  /* An attempt after a `disconnect` of the server begins with a pass the SDK itself asks for, before `getData`. */
  let isBegun = false
  let connectMs = 0
  const client = new Centrifuge(
    [
      { transport: 'websocket', endpoint: `${http.replace(/^http/u, 'ws')}/websocket` },
      { transport: 'http_stream', endpoint: `${http}/http_stream` },
      { transport: 'sse', endpoint: `${http}/sse` },
    ],
    {
      emulationEndpoint: `${http}/emulation`,
      getToken() {
        if (client.state === State.Connecting) {
          triedAt = now()
          isBegun = true
        }
        return issue()
      },
      async getData() {
        if (!isBegun) triedAt = now()
        isBegun = false
        if (triedAt >= pass.spentAt || triedAt - Math.max(heardAt, pass.askedAt) > TOLD_MS) await issue()
        if (client.state === State.Connecting) client.setToken(pass.token)
      },
      minReconnectDelay: RECONNECT_MS.min,
      maxReconnectDelay: RECONNECT_MS.max,
      timeout: CONNECT_MS,
      /* The life of the page has one owner, `./life.ts`. */
      pageEventTarget: new EventTarget(),
      ...listening(() => {
        heardAt = now()
        events.heard()
      }),
    },
  )

  function restart(): void {
    if (client.state === State.Disconnected) return
    client.disconnect()
    client.connect()
  }

  /** The person was told something after his rights were read for the pass, and the tab will not hear it: perhaps that they have changed. The
   *  new pass says who he is, and what comes after this joining is heard. Another history is told of by `lost`, to all tabs at one moment. */
  function isUnheard(circle: Circle, { streamPosition, wasRecovering, recovered }: SubscribedContext): boolean {
    const stood = pass.positions?.[circle]
    if (stood === undefined || streamPosition === undefined || recovered) return false
    if (stood.epoch !== streamPosition.epoch) return !wasRecovering
    return stood.offset !== streamPosition.offset
  }

  let closedBy = 0
  client.on(
    'connecting',
    guarded(({ reason }) => {
      isBegun = false
      events.turned('connecting', reason)
    }),
  )
  client.on(
    'disconnected',
    guarded(({ code, reason }) => {
      closedBy = code
      /* Ours: whoever has called it knows what comes next. */
      if (code === OURS) return
      if (code === STALE) {
        client.connect()
        return
      }
      events.turned('off', `${String(code)} ${reason}`)
      if (code === NO_SESSION || told.has(code)) return
      told.add(code)
      logger.warn(`the connection is closed for good, code ${String(code)}`, { reason })
    }),
  )

  /* While the answer to a connection is taken apart: its circles and what was missed come in one task. Later the server itself moves the
     connection between circles. */
  let isArriving = false
  let arrivedAt = Number.NEGATIVE_INFINITY
  let isMoved = false
  /** Another connection unless the server moves or closes this one by itself. */
  function restartUnlessMoved(): void {
    const own = arrivedAt
    setTimeout(() => {
      if (arrivedAt === own && !isMoved && client.state === State.Connected) restart()
    }, FOLLOWS_MS)
  }
  client.on(
    'connected',
    guarded(({ transport }) => {
      isArriving = true
      queueMicrotask(() => {
        isArriving = false
      })
      arrivedAt = now()
      isMoved = false
      connectMs = arrivedAt - triedAt
      events.turned('on', transport)
    }),
  )

  const items = new Map<string, Subscription>()
  let wanted: ReadonlySet<string> = new Set()
  /* The tab is told no names of channels, and every connection is in `all:<portal>`. */
  let portal: string | undefined

  function arrange(): void {
    for (const [item, subscription] of items) {
      if (wanted.has(item)) continue
      items.delete(item)
      subscription.unsubscribe()
      client.removeSubscription(subscription)
    }
    if (portal === undefined) return
    for (const item of wanted) {
      if (items.has(item)) continue
      const circle = `item/${item}` as const
      const subscription = client.newSubscription(channelOf(portal, circle), {
        getToken: async () => (await ask<RealtimeItemPass>('item', { item, headers })).token,
      })
      items.set(item, subscription)
      let isJoined = false
      subscription.on(
        'subscribed',
        guarded(() => {
          isJoined = true
          events.itemJoined(item)
        }),
      )
      subscription.on(
        'unsubscribed',
        guarded(() => {
          /* By the server: the person may not see the record any more. */
          if (isJoined && items.get(item) === subscription) events.left(circle)
        }),
      )
      subscription.on(
        'publication',
        guarded(({ data, offset }) => {
          events.message(circle, data, offset, false)
        }),
      )
      subscription.subscribe()
    }
  }

  /** `at`: the last frame it has got. */
  interface Followed {
    stream: Stream
    subscription?: Subscription
    at: Position
    token: string
  }
  const streams = new Map<string, Followed>()
  let wantedStreams: ReadonlyMap<string, Stream> = new Map()

  function follow(name: string, own: Followed): void {
    const { stream, at, token } = own
    const subscription = client.newSubscription(channelOf(portal!, `stream/${name}`), {
      since: at,
      token,
      async getToken() {
        /* An empty one is the end of the subscription. */
        own.token = (await stream.getToken()) ?? ''
        return own.token
      },
    })
    own.subscription = subscription
    subscription.on(
      'subscribed',
      guarded(({ recovered, streamPosition }) => {
        own.at = streamPosition!
        stream.joined({ recovered, position: streamPosition! })
      }),
    )
    subscription.on(
      'publication',
      guarded(({ data, offset }) => {
        own.at = { ...own.at, offset: offset! }
        stream.frame(data.d, offset!)
      }),
    )
    subscription.on(
      'unsubscribed',
      guarded(({ code }) => {
        if (own.subscription === subscription) stream.ended(code === UNKNOWN_CHANNEL ? 'off' : 'refused')
      }),
    )
    subscription.subscribe()
  }

  function unfollow(own: Followed): void {
    const { subscription } = own
    if (subscription === undefined) return
    /* Its end is ours. */
    delete own.subscription
    subscription.unsubscribe()
    client.removeSubscription(subscription)
  }

  function arrangeStreams(): void {
    for (const [name, own] of streams) {
      if (wantedStreams.get(name) === own.stream) continue
      streams.delete(name)
      unfollow(own)
    }
    if (portal === undefined) return
    for (const [name, stream] of wantedStreams) {
      if (streams.has(name)) continue
      const own = { stream, at: stream.since, token: '' }
      streams.set(name, own)
      follow(name, own)
    }
  }

  client.on(
    'subscribed',
    guarded((context) => {
      const circle = circleOf(context.channel)
      if (circle === undefined) return
      if (!isArriving) {
        isMoved = true
        dropPass()
      } else if (isUnheard(circle, context)) {
        dropPass()
        queueMicrotask(restart)
      }
      events.joined(circle, howJoined(context))
      if (circle !== 'all' || portal !== undefined) return
      portal = context.channel.slice('all:'.length)
      arrange()
      arrangeStreams()
    }),
  )
  client.on(
    'unsubscribed',
    guarded(({ channel }) => {
      const circle = circleOf(channel)
      if (circle === undefined) return
      if (!isArriving) {
        isMoved = true
        dropPass()
      }
      events.left(circle)
    }),
  )
  client.on(
    'publication',
    guarded(({ channel, data, offset }) => {
      const circle = circleOf(channel)
      if (circle === undefined) return
      if (data?.t === '@pass') {
        dropPass()
        /* Among what was missed: the server has moved the connection the tab had, and this one was opened with the former pass. */
        if (isArriving) queueMicrotask(restart)
        else if (now() - arrivedAt < YOUNG_MS) restartUnlessMoved()
      }
      events.message(circle, data, offset, isArriving)
    }),
  )

  function watch(item: string, { passOf, joined, left, message }: Parameters<Connection['watch']>[1]) {
    if (portal === undefined || client.state !== State.Connected) return undefined
    const subscription = client.newSubscription(channelOf(portal, `item/${item}`), {
      async getToken() {
        const own = await passOf()
        if (own === undefined) throw new UnauthorizedError('')
        return own
      },
    })
    let isLeft = false
    const leave = (): void => {
      if (isLeft) return
      isLeft = true
      subscription.unsubscribe()
      client.removeSubscription(subscription)
    }
    subscription.on('subscribed', guarded(joined))
    subscription.on(
      'publication',
      guarded(({ data }) => message(data)),
    )
    subscription.on(
      'unsubscribed',
      guarded(() => {
        if (!isLeft) left()
      }),
    )
    subscription.subscribe()
    return leave
  }

  let isPaused = false
  client.connect()

  return {
    client,
    setItems(next) {
      wanted = new Set(next)
      arrange()
    },
    setStreams(next) {
      wantedStreams = next
      arrangeStreams()
    },
    rejoinStreams() {
      for (const [name, own] of streams) {
        unfollow(own)
        follow(name, own)
      }
    },
    watch,
    restart,
    renew() {
      dropPass()
      if (client.state === State.Connecting) restart()
      else if (!isPaused) client.connect()
    },
    pause() {
      if (client.state === State.Disconnected) return
      isPaused = true
      reporting.setAsleep(true)
      client.disconnect()
    },
    resume() {
      if (!isPaused) return
      isPaused = false
      reporting.setAsleep(false)
      dropPass()
      client.connect()
    },
    revive() {
      if (closedBy === NO_SESSION) return
      dropPass()
      client.connect()
    },
    probe() {
      /* There is no such call: the refusal is the answer. */
      client.rpc('ping', {}).catch(() => {})
      return Math.min(PROBE_MS.max, Math.max(PROBE_MS.min, 3 * connectMs))
    },
    heardAt: () => heardAt,
    triedAt: () => triedAt,
    ahead: () => ahead,
    close() {
      reporting.stop()
      client.removeAllListeners()
      client.disconnect()
    },
  }
}
