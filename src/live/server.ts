/* LIVE CONNECTION, SERVER: refusal before 101, channels, limits and the order of the first frames. Delivery is to
   its own process only: the bridge between pods and frame versions are left to the project. No Nitro app and no
   virtual modules: server modules call `send` in a bare `bun test` too. */

import type { Peer } from 'crossws'
import { defineWebSocketHandler, type EventHandler } from 'nitro/h3'

import type { SessionUser } from '../access/index.ts'
import { requestSession, type RequestSession } from '../access/server/session.ts'
import {
  SESSION_UNAVAILABLE,
  SESSION_UNAVAILABLE_MESSAGE,
  SESSION_UNAVAILABLE_RETRY_AFTER,
  UNAUTHORIZED,
} from '../access/session-problem.ts'
import { createAppError } from '../errors/server.ts'
import { createLogger, createLogThrottle } from '../sentry/runtime/logger.ts'
import { PING, PONG } from './protocol.ts'

export interface LiveAuthorization {
  /** The upgrade request: URL with parameters, and headers. */
  request: Request
  user: SessionUser
  session: RequestSession
}

export interface LiveAccess<Data> {
  channels: Iterable<string>
  /** What the project needs to know about the socket later: `close` uses it to pick, e.g., one session's sockets. */
  data?: Data
}

export interface LivePeer<Data> {
  readonly data: Data
  readonly channels: ReadonlySet<string>
  /** A frame to this socket, bypassing the first-frame queue. */
  send: (text: string) => void
  close: (code: number, reason?: string) => void
}

export interface LiveSocketOptions<Data> {
  /** Decides which channels a signed-in user's socket joins; `false` means 403. */
  authorize: (authorization: LiveAuthorization) => LiveAccess<Data> | false | Promise<LiveAccess<Data> | false>
  /** The connection's first frame: until `onOpen` finishes, `send` frames for this socket wait. */
  onOpen?: (peer: LivePeer<Data>) => void | Promise<void>
  /** Every client frame, pings included: the package has already sent the reply to a ping. */
  onMessage?: (peer: LivePeer<Data>, text: string) => void | Promise<void>
  /** Connections per process (500) and per user (20). */
  limits?: { pod?: number; user?: number }
}

export interface LiveClose<Data> {
  /** 4401 means no session, 4403 means not allowed: the client calls `onRefused` and returns to the same address only after
   *  30–60 s. The ban is enforced by `authorize`, not by the code. */
  code: number
  where?: (data: Data) => boolean
}

export interface LiveSocket<Data> {
  /** The socket handler: `export default live.handler` on a path from `stack.server.websocket`. */
  readonly handler: EventHandler
  send: (channel: string, text: string) => void
  close: (channel: string, options: LiveClose<Data>) => void
  /** All sockets of the process, whatever channels they are in: e.g. after a break, when frames may have been lost. */
  closeAll: (code: number) => void
  size: () => number
}

const POD_LIMIT = 500
const USER_LIMIT = 20
/* The package's client sends only a ping every 30 s: a burst of 10 frames plus one frame per second
 * on top is a margin of orders of magnitude. */
const FRAME_BURST = 10
const FRAME_REFILL_MS = 1_000
/* How many frames a socket buffers while `onOpen` prepares the first one: beyond that, order is cheaper than loss. */
const QUEUE_LIMIT = 64
/* From the decision at upgrade to `open` is one tick. */
const RESERVATION_MS = 10_000
const SEAT = 'nuxtStackLive'

interface Seat<Data> {
  readonly userId: string
  readonly channels: ReadonlySet<string>
  readonly data: Data
  socket?: Peer
  peer?: LivePeer<Data>
  /** Frames waiting for `onOpen` to finish; `undefined` means there is nothing to wait for. */
  queue?: string[] | undefined
  expiry?: NodeJS.Timeout
  frames: number
  framedAt: number
  hasFlooded: boolean
  hasOverflowed: boolean
}

/* Without `channel` it is `closeAll`. */
interface Closed<Data> {
  channel?: string
  where?: ((data: Data) => boolean) | undefined
}

const logger = createLogger('live')

function refuse(statusCode: number, code: string, message: string, headers = new Headers()): Response {
  return Response.json(createAppError({ statusCode, code, message }), { status: statusCode, headers })
}

function unavailable(headers = new Headers()): Response {
  headers.set('retry-after', SESSION_UNAVAILABLE_RETRY_AFTER)
  return refuse(503, SESSION_UNAVAILABLE, SESSION_UNAVAILABLE_MESSAGE, headers)
}

/* Host only: TLS terminates at the gateway, the pod sees http, while `Origin` arrives with https. */
function isOwnOrigin({ headers }: Request): boolean {
  const origin = headers.get('origin')
  return origin === null || (URL.canParse(origin) && new URL(origin).host === headers.get('host')?.toLowerCase())
}

/* Frame bucket: continuous refill, monotonic clock. */
function takesFrame(seat: Seat<unknown>): boolean {
  const now = performance.now()
  seat.frames = Math.min(FRAME_BURST, seat.frames + (now - seat.framedAt) / FRAME_REFILL_MS)
  seat.framedAt = now
  if (seat.frames < 1) return false
  seat.frames -= 1
  return true
}

/** The app's web socket: who connects, to which channels, and what to tell them immediately. */
export function defineLiveSocket<Data = unknown>({
  authorize,
  onOpen,
  onMessage,
  limits: { pod = POD_LIMIT, user: perUser = USER_LIMIT } = {},
}: LiveSocketOptions<Data>): LiveSocket<Data> {
  const seats = new Set<Seat<Data>>()
  const channelSeats = new Map<string, Set<Seat<Data>>>()
  /* Upgrades in progress, each with what was closed while it was reading the session. They also occupy the pod's slots: otherwise a wave of
     reconnects would get past the limit in full and go on to read sessions. */
  const upgrading = new Set<Closed<Data>[]>()
  const refusals = createLogThrottle(60_000)

  function tooMany(statusCode: 429 | 503, limit: 'pod' | 'user', userId?: string): Response {
    const suppressed = refusals(limit)
    if (suppressed !== undefined) {
      logger.warn('апгрейд сокета отклонён: достигнут предел', { limit, userId, open: seats.size, suppressed })
    }
    return refuse(statusCode, 'TOO_MANY_CONNECTIONS', 'Слишком много соединений')
  }

  function release(seat: Seat<Data>): void {
    seats.delete(seat)
    clearTimeout(seat.expiry)
    for (const channel of seat.channels) {
      const members = channelSeats.get(channel)
      members?.delete(seat)
      if (members?.size === 0) channelSeats.delete(channel)
    }
  }

  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own `upgrade` hook puts this here */
  const seatOf = (socket: Peer): Seat<Data> => socket.context[SEAT] as Seat<Data>

  const handler = defineWebSocketHandler({
    /* Refusal is an HTTP response: after 101 the client would treat the connection as successful and reset the reconnect delay. */
    async upgrade(request) {
      if (seats.size + upgrading.size >= pod) return tooMany(503, 'pod')
      const closedMeanwhile: Closed<Data>[] = []
      upgrading.add(closedMeanwhile)
      const cookies = new Headers()
      try {
        if (!isOwnOrigin(request)) return refuse(403, 'FORBIDDEN', 'Чужой источник')
        const url = new URL(request.url, 'http://localhost')
        const state = await requestSession({ req: request, url, res: { headers: cookies }, context: {} })
        if (state.status !== 'user') {
          if (state.status === 'unavailable') return unavailable(cookies)
          if (state.status === 'banned') return refuse(403, 'ACCOUNT_BANNED', 'Ваш аккаунт заблокирован', cookies)
          return refuse(401, UNAUTHORIZED, 'Требуется авторизация')
        }

        const access = await authorize({ request, user: state.user, session: state.session })
        if (access === false) return refuse(403, 'FORBIDDEN', 'У вас нет доступа к этому ресурсу', cookies)
        const channels = new Set(access.channels)
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- when there is no `data`, the project does not read it anyway */
        const data = access.data as Data
        /* The session could have been revoked after we read it: such a socket would stay subscribed. */
        const isClosed = ({ channel, where }: Closed<Data>): boolean =>
          (channel === undefined || channels.has(channel)) && (where?.(data) ?? true)
        if (closedMeanwhile.some(isClosed)) return refuse(401, UNAUTHORIZED, 'Требуется авторизация')
        const userId = state.user.id
        let ofUser = 0
        for (const seat of seats) if (seat.userId === userId) ofUser += 1
        if (ofUser >= perUser) return tooMany(429, 'user', userId)

        const seat: Seat<Data> = {
          userId,
          channels,
          data,
          frames: FRAME_BURST,
          framedAt: performance.now(),
          hasFlooded: false,
          hasOverflowed: false,
        }
        seats.add(seat)
        /* A client that vanished while the session was being read reaches neither `open` nor `close`:
         * without a deadline the seat stays taken until restart. */
        seat.expiry = setTimeout(() => {
          release(seat)
        }, RESERVATION_MS)
        /* Reading the session extends it: the new cookie goes out with the 101 response. */
        return { context: { [SEAT]: seat }, headers: cookies }
      } catch (error) {
        logger.error('апгрейд сокета упал', error)
        return unavailable(cookies)
      } finally {
        upgrading.delete(closedMeanwhile)
      }
    },

    async open(socket) {
      const seat = seatOf(socket)
      clearTimeout(seat.expiry)
      seat.socket = socket
      seat.peer = {
        data: seat.data,
        channels: seat.channels,
        send: (text) => {
          socket.send(text)
        },
        close: (code, reason) => {
          release(seat)
          socket.close(code, reason)
        },
      }
      for (const channel of seat.channels) {
        const members = channelSeats.get(channel)
        if (members === undefined) channelSeats.set(channel, new Set([seat]))
        else members.add(seat)
      }
      if (onOpen === undefined) return
      const queue: string[] = []
      seat.queue = queue
      try {
        await onOpen(seat.peer)
      } catch (error) {
        logger.error('onOpen сокета упал: кадры идут без первого', error)
      } finally {
        /* A seat revoked during this time won't get the queue: its socket is already closed, and Bun drops the frame. */
        seat.queue = undefined
        for (const text of queue) socket.send(text)
      }
    },

    async message(socket, message) {
      const seat = seatOf(socket)
      /* We drop a flood silently and don't close the socket: a closed one would come back immediately. */
      if (!takesFrame(seat)) {
        if (!seat.hasFlooded) {
          seat.hasFlooded = true
          logger.warn('кадры сокета сверх предела отброшены', { userId: seat.userId })
        }
        return
      }
      const text = message.text()
      if (text === PING) socket.send(PONG)
      try {
        await onMessage?.(seat.peer!, text)
      } catch (error) {
        logger.error('onMessage сокета упал', error)
      }
    },

    close(socket) {
      release(seatOf(socket))
    },
  })

  return {
    handler,
    send(channel, text) {
      for (const seat of channelSeats.get(channel) ?? []) {
        if (seat.queue !== undefined) {
          if (seat.queue.length < QUEUE_LIMIT) {
            seat.queue.push(text)
            continue
          }
          if (!seat.hasOverflowed) {
            seat.hasOverflowed = true
            logger.warn('очередь первого кадра переполнена: кадры идут раньше него', { userId: seat.userId })
          }
        }
        seat.socket?.send(text)
      }
    },
    close(channel, { code, where }) {
      for (const closed of upgrading) closed.push({ channel, where })
      /* We release immediately, not on the close event: a frame sent right after must not reach a revoked session. */
      for (const seat of channelSeats.get(channel) ?? []) {
        if (where !== undefined && !where(seat.data)) continue
        release(seat)
        seat.socket?.close(code)
      }
    },
    closeAll(code) {
      for (const closed of upgrading) closed.push({})
      for (const seat of seats) {
        release(seat)
        seat.socket?.close(code)
      }
    },
    size: () => seats.size,
  }
}
