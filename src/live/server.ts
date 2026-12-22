/* ЖИВОЕ СОЕДИНЕНИЕ, СЕРВЕР: отказ до 101, каналы, лимиты и порядок первых кадров. Доставка — своему процессу: мост между подами и
   версии кадров остаются за проектом. Без приложения Nitro и виртуальных модулей: `send` зовут и модули сервера в голом `bun test`. */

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
  /** Запрос апгрейда: адрес с параметрами и заголовки. */
  request: Request
  user: SessionUser
  session: RequestSession
}

export interface LiveAccess<Data> {
  channels: Iterable<string>
  /** Что проекту знать о сокете потом: по ним `close` выбирает, например, сокеты одной сессии. */
  data?: Data
}

export interface LivePeer<Data> {
  readonly data: Data
  readonly channels: ReadonlySet<string>
  /** Кадр этому сокету, мимо очереди первого кадра. */
  send: (text: string) => void
  close: (code: number, reason?: string) => void
}

export interface LiveSocketOptions<Data> {
  /** Решает, на какие каналы сядет сокет вошедшего; `false` — 403. */
  authorize: (authorization: LiveAuthorization) => LiveAccess<Data> | false | Promise<LiveAccess<Data> | false>
  /** Первый кадр соединения: пока не закончил, кадры `send` этому сокету ждут. */
  onOpen?: (peer: LivePeer<Data>) => void | Promise<void>
  /** Каждый кадр клиента, пинг тоже: ответ на него пакет уже отправил. */
  onMessage?: (peer: LivePeer<Data>, text: string) => void | Promise<void>
  /** Соединений на процесс (500) и на одного пользователя (20). */
  limits?: { pod?: number; user?: number }
}

export interface LiveClose<Data> {
  /** 4401 — сессии нет, 4403 — нельзя: клиент зовёт `onRefused` и по прежнему адресу возвращается лишь через 30–60 с. Запрет держит
   *  `authorize`, а не код. */
  code: number
  where?: (data: Data) => boolean
}

export interface LiveSocket<Data> {
  /** Ручка сокета: `export default live.handler` на пути из `stack.server.websocket`. */
  readonly handler: EventHandler
  send: (channel: string, text: string) => void
  close: (channel: string, options: LiveClose<Data>) => void
  /** Все сокеты процесса, в каких бы каналах ни сидели: например, после разрыва, когда кадры могли пропасть. */
  closeAll: (code: number) => void
  size: () => number
}

const POD_LIMIT = 500
const USER_LIMIT = 20
/* Клиент пакета шлёт только пинг раз в 30 с: всплеск в 10 кадров и по кадру в секунду сверх — запас на порядки. */
const FRAME_BURST = 10
const FRAME_REFILL_MS = 1_000
/* Сколько кадров сокет копит, пока `onOpen` готовит первый: дальше порядок дешевле потери. */
const QUEUE_LIMIT = 64
/* От решения на апгрейде до `open` — один такт. */
const RESERVATION_MS = 10_000
const SEAT = 'nuxtStackLive'

interface Seat<Data> {
  readonly userId: string
  readonly channels: ReadonlySet<string>
  readonly data: Data
  socket?: Peer
  peer?: LivePeer<Data>
  /** Кадры, ждущие конца `onOpen`; `undefined` — ждать нечего. */
  queue?: string[] | undefined
  expiry?: NodeJS.Timeout
  frames: number
  framedAt: number
  hasFlooded: boolean
  hasOverflowed: boolean
}

/* Без `channel` — `closeAll`. */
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

/* Только хост: TLS кончается на шлюзе, под видит http, а в `Origin` приходит https. */
function isOwnOrigin({ headers }: Request): boolean {
  const origin = headers.get('origin')
  return origin === null || (URL.canParse(origin) && new URL(origin).host === headers.get('host')?.toLowerCase())
}

/* Ведро кадров: непрерывное пополнение, часы монотонные. */
function takesFrame(seat: Seat<unknown>): boolean {
  const now = performance.now()
  seat.frames = Math.min(FRAME_BURST, seat.frames + (now - seat.framedAt) / FRAME_REFILL_MS)
  seat.framedAt = now
  if (seat.frames < 1) return false
  seat.frames -= 1
  return true
}

/** Веб-сокет приложения: кто подключается, на какие каналы и что ему сразу сказать. */
export function defineLiveSocket<Data = unknown>({
  authorize,
  onOpen,
  onMessage,
  limits: { pod = POD_LIMIT, user: perUser = USER_LIMIT } = {},
}: LiveSocketOptions<Data>): LiveSocket<Data> {
  const seats = new Set<Seat<Data>>()
  const channelSeats = new Map<string, Set<Seat<Data>>>()
  /* Апгрейды в работе, у каждого — что закрыли, пока он читал сессию. Они же занимают места пода: иначе волна переподключений
     целиком прошла бы предел и пошла читать сессии. */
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

  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- это место кладёт наш же хук `upgrade` */
  const seatOf = (socket: Peer): Seat<Data> => socket.context[SEAT] as Seat<Data>

  const handler = defineWebSocketHandler({
    /* Отказ — HTTP-ответом: после 101 клиент счёл бы соединение удавшимся и сбросил паузу переподключения. */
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
          /* Без cookie: гостю от чтения достаётся только удаление мёртвой, а Chromium применяет Set-Cookie и отказанного рукопожатия —
             оно стёрло бы новую, которую поставил тот же запрос, что кончил сессию. */
          return refuse(401, UNAUTHORIZED, 'Требуется авторизация')
        }

        const access = await authorize({ request, user: state.user, session: state.session })
        if (access === false) return refuse(403, 'FORBIDDEN', 'У вас нет доступа к этому ресурсу', cookies)
        const channels = new Set(access.channels)
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- без `data` проект их и не читает */
        const data = access.data as Data
        /* Сессию могли отозвать после того, как мы её прочитали: такой сокет остался бы подписанным. */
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
        /* Клиент, пропавший во время чтения сессии, не дойдёт ни до `open`, ни до `close`: без срока место занято до перезапуска. */
        seat.expiry = setTimeout(() => {
          release(seat)
        }, RESERVATION_MS)
        /* Чтение сессии продлевает её: новая cookie уходит с ответом 101. */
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
        /* Отозванному за это время очередь не уйдёт: его сокет уже закрыт, и Bun кадр отбрасывает. */
        seat.queue = undefined
        for (const text of queue) socket.send(text)
      }
    },

    async message(socket, message) {
      const seat = seatOf(socket)
      /* Флуд отбрасываем молча и сокет не рвём: закрытый вернулся бы сразу же. */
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
      /* Снимаем сразу, а не по событию закрытия: кадр, отправленный следом, не должен дойти до отозванной сессии. */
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
