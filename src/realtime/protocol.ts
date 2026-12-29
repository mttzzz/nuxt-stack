/* WHAT TRAVELS between a portal, the gate, Centrifugo and the tab. Pure: the server, the gate and the tab import it.

   A portal names CIRCLES of people (`user/17`, `group/moscow`), never channels. The gate turns a circle into a channel of
   that portal's own area (`user:my-app.17`), so a portal has no way to name another one's. */

import type { Days } from './days.ts'
import type { Difference } from './difference.ts'
import type { Sum } from './sums.ts'

/** `item`: whoever has the record open; joined and left by the tab. The rest is joined by the server at the connection. */
export const CIRCLE_KINDS = ['all', 'user', 'session', 'group', 'item'] as const
export type CircleKind = (typeof CIRCLE_KINDS)[number]

export type Circle = 'all' | `${Exclude<CircleKind, 'all'>}/${string}`

const PORTAL = /^[a-z][\da-z-]{0,30}$/u
/* `:`, `#` and `$` mean something in a channel name of Centrifugo. */
const NAME = /^[\w./~-]{1,128}$/u

export const isPortal = (name: string): boolean => PORTAL.test(name)

export function isCircle(value: unknown): value is Circle {
  if (typeof value !== 'string') return false
  if (value === 'all') return true
  const at = value.indexOf('/')
  const kind = value.slice(0, at)
  return kind !== 'all' && CIRCLE_KINDS.some((known) => known === kind) && NAME.test(value.slice(at + 1))
}

/** What the gate takes in one call. */
export const CIRCLES_MAX = 1_000

/** `item/claims/*`, for `publish` alone: every record of the kind that somebody has open. A bulk does not know which, the gate does. */
export const isOpenItems = (value: unknown): value is `item/${string}/*` =>
  typeof value === 'string' && /^item\/[^*]+\/\*$/u.test(value) && isCircle(`${value.slice(0, -1)}0`)

/** What a model answers, frame by frame, to whoever watches it: no circle of people. Joined by the tab with a pass of its own, and only for
 *  portals the gate has given streams to. */
export type StreamName = `stream/${string}`
export const isStream = (value: unknown): value is StreamName =>
  typeof value === 'string' && value.startsWith('stream/') && NAME.test(value.slice('stream/'.length))

/** The topic of a frame the package sends; a caller of the gate may take his own. */
export const STREAM_TOPIC = 'frame'
/** The one before the first frame. */
export const STREAM_START: Position = { offset: 0, epoch: '' }

/** The channel of a circle, or of a stream, in the area of `portal`. */
export function channelOf(portal: string, circle: Circle | StreamName): string {
  if (circle === 'all') return `all:${portal}`
  const at = circle.indexOf('/')
  return `${circle.slice(0, at)}:${portal}.${circle.slice(at + 1)}`
}

/** The way back, for the tab: a channel of its own portal is a circle again. */
export function circleOf(channel: string): Circle | undefined {
  if (channel.startsWith('all:')) return 'all'
  const found = /^(?<kind>[a-z]+):[\da-z-]+\.(?<name>.+)$/u.exec(channel)?.groups
  const circle = `${found?.kind ?? ''}/${found?.name ?? ''}`
  return isCircle(circle) ? circle : undefined
}

/** A publication: a topic with its data, or a word of the package itself. */
export type Frame =
  /** `n`: how many connections hear it, set by the gate; the tab spreads its reading by it. */
  | {
      t: string
      d?: unknown
      n?: number
      /** Set by `tell` when a `Told` goes to a list of circles: a tab that is in two of them applies it once. */
      i?: string
      /** Of a frame of a stream, as the portal has numbered it, and the print of its key: by both a frame said again is told from another. */
      seq?: number
      k?: string
      /** When it was committed, `Date.now()` of the server: on one message of a portal in ten seconds, to measure the way. */
      s?: number
    }
  /** A publication was lost on the way: read again what is on the screen. */
  | {
      t: '@resync'
      n?: number
      /** Said by the gate itself, so many ms after the engine of Centrifugo was back: a tab whose connection was found to lack something and
       *  renewed since then has all of it. */
      within?: number
    }
  /** The circles of the person have changed: the pass in the hands of the tab is of the former ones and is not to be used again. `at`:
   *  `Date.now()` of the gate as it said so. */
  | { t: '@pass'; at?: number }

/** Rows of a table have changed: `t` is the name of the table. Without `ids` there are too many to be named. */
export interface RowsChanged {
  ids?: readonly string[]
  /** Of the rows as they were and as they are, see `./days.ts`; absent when the table names none, or when it is not known of every row. */
  days?: Days
  /** The transactions that have changed them, see `./place.ts`. */
  at?: string
}

/** A PUSH: a query has been run again after a change, for the tabs that have joined its channel. */
export const PUSH = '~push'
export interface Push {
  /** The snapshot of the run, see `./place.ts`; without it the run has failed. */
  at?: string
  /** The state the answer has now. */
  to?: string
  /** From the state before it; absent when nothing has changed, or when it does not fit into a message: whoever has another state reads. */
  difference?: Difference
  /** Nothing more will come here. */
  isOver?: true
}

/** The channels of queries are records of a kind of their own, under the circle that may see the rows: whoever leaves the circle is taken off
 *  all of them. */
export const QUERIES = '~query'
/** Good for joining for so long, and for staying: each renewal reads the right again. */
export const JOIN_SECONDS = 5
export const STAY_SECONDS = 60

/** More than this is not a message but a page to be read: the history of every channel is kept in memory. */
export const MESSAGE_BYTES_MAX = 4096
/** `d` of a frame of a stream, as JSON. */
export const STREAM_BYTES_MAX = 256 * 1024

/** Where a channel stands: what was published after it is what the tab has missed. */
export interface Position {
  offset: number
  epoch: string
}

/* THE GATE. `POST <gate>/v1/<call>` with `authorization: Bearer <key of the portal>`. A refusal is a status (401, 403, 413,
   422, 429 with `retry-after`) with `{ message }`, and is never worth repeating; 5xx and silence are. */
export interface GateCalls {
  publish: {
    body: {
      messages: readonly {
        /** Circles, or `item/<kind>/*` (`isOpenItems`). Or one stream; a call with frames of streams has nothing else in it. */
        to: readonly Circle[] | readonly [StreamName]
        frame: Frame
        /** The same key within five minutes is written once: a repeat after a lost answer. It is answered with the position of the first. */
        key?: string | undefined
        /** Of a frame of a stream: grows with each. One that comes after a greater one is dropped, and is not written. */
        seq?: number | undefined
        /** Milliseconds since the commit it tells of; just now when not said. */
        age?: number | undefined
        /** Another portal's circles: only a pair named in the settings of the gate. */
        portal?: string | undefined
      }[]
      /** Frames of streams alone: the gate gives up after so many ms, 2,000 when not said. Less than the caller waits for the gate. */
      patience?: number
    }
    /** In the order of the messages: where each now stands in its first circle, zero when nobody has a record open; `false`: not written.
     *  Of frames of one stream those after one that was not written are not written either. */
    answer: { published: (Position | false)[] }
  }
  /** A pass for a connection: the circles are joined by the server. */
  token: {
    /** `isVisit`: an "enter as" visit, which `present` does not count. When the rights of the person were read: `readMs`, how long ago that
     *  was begun, or `since`, after his own circle was seen to stand there. */
    body: {
      user: string
      circles: readonly Circle[]
      seconds: number
      isVisit?: boolean
      readMs?: number
      since?: Position | undefined
    }
    /** With either of them: `at`, where his own circle stands, and `isStale` when his rights may have changed since they were read. Neither
     *  while Centrifugo is silent, nor from a gate that does not know the question yet. */
    answer: { token: string; at?: Position; isStale?: boolean }
  }
  /** A pass for one `item` or one stream, joined by the tab. */
  itemToken: {
    /** `joinSeconds`: the pass is good for joining for so long only; `seconds` is then how long the tab stays without a new one. */
    body: { user: string; circle: Circle | StreamName; seconds: number; joinSeconds?: number }
    answer: { token: string; channel: string }
  }
  /** How many connections are in each of the circles, not older than a second. */
  listeners: { body: { circles: readonly Circle[] }; answer: { counts: number[] } }
  /** Asked before the data are read; a circle that did not answer in time is absent. */
  positions: { body: { circles: readonly Circle[] }; answer: { positions: Partial<Record<Circle, Position>> } }
  /** Has the person a tab open? When it cannot be known the answer is a refusal, not `false`. */
  present: { body: { user: string }; answer: { isPresent: boolean } }
  /** Every connection of the person is closed and comes back with a new pass, or does not when there is no session. */
  disconnect: { body: { user: string }; answer: { ok: true } }
  /** Live connections of the person are moved between circles, without a break. */
  move: { body: { user: string; join: readonly Circle[]; leave: readonly Circle[] }; answer: { ok: true } }
  /** What a pod and its tabs have counted since the former call, by the table of `metrics.ts`: the gate alone is scraped. */
  stats: { body: { sums: readonly Sum[] }; answer: { ok: true } }
}

/** On a read that a message has caused: such reads wait for each other on the server, and go past a cache. */
export const REREAD_HEADER = 'x-realtime-read'

/** What a tab has counted since the last time (`textOf` in `sums.ts`), beside its question for a pass. */
export const REPORT_HEADER = 'x-realtime-report'

/** On a read of a live query: the state of the answer the tab has, `none` when it has none. On the answer: what has come, `same`,
 *  `difference` or `whole`, and the state it leads to. */
export const STATE_HEADER = 'x-realtime-state'
/** The tab has no state yet and will come again. */
export const NO_STATE = 'none'

/** On an answer: the channel where the changes of this query are pushed, and the tables they are of: `~query/group/7/… claims,partners`. */
export const CHANNEL_HEADER = 'x-realtime-channel'
/** On a read: the channel the tab wants to join, or to stay in. On the answer: the pass for it. */
export const JOIN_HEADER = 'x-realtime-join'

/** `GET /api/realtime/token` of a portal; 401 without a session, 204 where the portal has no gate: the tab stays off and does
 *  not ask again; 503 while the gate is silent: ask later. */
export interface RealtimePass {
  token: string
  seconds: number
  /** `Date.now()` of the server as it answered, and how many ms it had worked on it: the clock of a tab may be wrong by minutes. */
  now?: number
  took?: number
  /** The person as the server has just read him, by `nameOfPerson`: a tab that knows another one asks for its session. */
  who?: string
  /** Where the person's own circle stood, with no word of changed rights since these were read. A tab that joins it elsewhere has not heard
   *  something, and this pass may be of the former ones. */
  positions?: Partial<Record<Circle, Position>>
}

/** `POST /api/realtime/item` of a portal with `{ item: 'claim/17' }`; 403 when the person may not see the record. */
export interface RealtimeItemPass extends RealtimePass {
  channel: string
}
