/* THE GATE between the portals and the only API key of Centrifugo. Every channel and every person is put into the area of the
   portal whose key came with the call, so there is no way to say another portal's name except the list of pairs. */

import { timingSafeEqual } from 'node:crypto'

import { EXPIRED, withDeadline } from '../../server/deadline.ts'
import { ATTEMPT_MS, GATE_MS } from '../patience.ts'
import {
  channelOf,
  type Circle,
  type Frame,
  type GateCalls,
  isCircle,
  isOpenItems,
  MESSAGE_BYTES_MAX,
  type Position,
} from '../protocol.ts'
import { createAudience } from './audience.ts'
import { createCentrifugo, failureOf, Unreachable } from './centrifugo.ts'
import { createLimits, HEARD_PER_UNIT } from './limits.ts'
import { createMetrics } from './metrics.ts'
import type { Settings } from './settings.ts'

const BODY_BYTES_MAX = 1024 * 1024
const MESSAGES_MAX = 100
/* Of all messages of a call together. */
const CIRCLES_MAX = 1000
/* Together with the open `item` they stay under `channel_limit` of `centrifugo.json`. */
const JOINED_MAX = 200
const TOPIC_MAX = 100
const KEY_MAX = 200
const MARK_MAX = 64
const PASS_SECONDS_MAX = 3600

/* A pass is a signature, a position is one read, and so is a circle of a message said again. */
const LIGHT = 0.1

/* Read even when the portal has used up its share: it may be to everybody. A hundred marks fit. */
const SHORT_BYTES = 16 * 1024

/* Whoever has a record open is found within half the time of the call; the other half is for the message. */
const OPEN_MS = GATE_MS / 2

/* Beside `user:` in a pass of an "enter as" visit: the visitor hears all, and `present` can take him off. */
const VISIT = 'visit'

/* The SDK comes back after it, drops its pass and its positions and asks for new ones. */
const COME_BACK = { code: 3014, reason: 'new pass' }

/* Held by the settings of Centrifugo, `client.token`. */
const ISSUER = 'realtime-gate'
const AUDIENCE = 'centrifugo'

type Call = keyof GateCalls
type Reason = 'key' | 'pair' | 'shape' | 'size' | 'rate' | 'memory' | 'path'

class Refusal extends Error {
  readonly status: number
  readonly reason: Reason

  constructor(status: number, reason: Reason, message: string) {
    super(message)
    this.status = status
    this.reason = reason
  }
}

const malformed = (message: string): Refusal => new Refusal(422, 'shape', message)
const tooMuch = (message: string): Refusal => new Refusal(413, 'size', message)

type Fields = Readonly<Record<string, unknown>>
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function circlesOf(
  value: unknown,
  field: string,
  max: number,
  isAllowed: (circle: unknown) => boolean = isCircle,
): Circle[] {
  if (!Array.isArray(value) || !value.every((circle) => isAllowed(circle))) {
    throw malformed(`${field}: нужен список кругов вида «all», «user/17», «group/moscow»`)
  }
  if (value.length > max) throw tooMuch(`${field}: кругов ${String(value.length)}, а можно не больше ${String(max)}`)
  return value
}

/* A person's id obeys the rule for names of circles: it is one, `user/<id>`. */
function personOf(portal: string, value: unknown): string {
  if (typeof value !== 'string' || !isCircle(`user/${value}`)) throw malformed('user: нужен id человека, строкой')
  return `${portal}.${value}`
}

function frameOf(value: unknown): { frame: Frame; payload: number } {
  if (!isFields(value) || typeof value.t !== 'string') throw malformed('frame: нужен { t, d }')
  const { t, d, i } = value
  if (t === '@resync' || t === '@pass') return { frame: { t }, payload: t.length }
  if (t === '' || t.length > TOPIC_MAX || t.startsWith('@')) throw malformed('frame.t: такой темы быть не может')
  if (i !== undefined && (typeof i !== 'string' || i.length > MARK_MAX))
    throw malformed('frame.i: нужна короткая строка')
  const frame = { t, d, i }
  const payload = Buffer.byteLength(JSON.stringify(frame))
  if (payload > MESSAGE_BYTES_MAX) {
    throw tooMuch(`сообщение «${t}» — ${String(payload)} байт, а можно не больше ${String(MESSAGE_BYTES_MAX)}`)
  }
  return { frame, payload }
}

function secondsOf(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= PASS_SECONDS_MAX) return value
  throw malformed(`seconds: нужно целое число от 1 до ${String(PASS_SECONDS_MAX)}`)
}

async function bodyOf(request: Request): Promise<Fields> {
  const refusal = tooMuch(`тело вызова: можно не больше ${String(BODY_BYTES_MAX / 1024)} КБ`)
  if (Number(request.headers.get('content-length')) > BODY_BYTES_MAX) throw refusal
  const text = await request.text()
  if (text.length > BODY_BYTES_MAX) throw refusal
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw malformed('тело вызова: нужен JSON')
  }
  if (!isFields(body)) throw malformed('тело вызова: нужен объект')
  return body
}

/* A circle without history has no epoch: written, and nowhere to go back to. */
const positionOf = ({ offset = 0, epoch = '' }: Partial<Position> = {}): Position => ({ offset, epoch })

const isAddress = (value: unknown): boolean => isCircle(value) || isOpenItems(value)

const hasHistory = (circle: string): boolean => !/^item[/:]/u.test(circle)

const encoded = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const JWT_HEADER = encoded({ alg: 'HS256', typ: 'JWT' })

export type Gate = ReturnType<typeof createGate>

export function createGate(settings: Settings) {
  const { keys, pairs, tokenSecret } = settings
  const centrifugo = createCentrifugo({ url: settings.centrifugo, apiKey: settings.apiKey, nodes: settings.nodes })
  const audience = createAudience(centrifugo)
  const metrics = createMetrics()
  let hasAnswered = false
  const known = [...keys].flatMap(([portal, own]) => own.map((digest) => ({ portal, digest })))
  const limits = createLimits(settings.limits)

  /** Every known key is compared, whichever fits: the time of an answer tells nothing about them. */
  function portalOf(request: Request): string {
    const key = /^Bearer (?<key>\S+)$/u.exec(request.headers.get('authorization') ?? '')?.groups?.key ?? ''
    const given = new Bun.CryptoHasher('sha256').update(key).digest()
    let found: string | undefined
    for (const { portal, digest } of known) if (timingSafeEqual(digest, given)) found = portal
    if (found === undefined) throw new Refusal(401, 'key', 'Такого ключа портала нет')
    return found
  }

  function take(portal: string, kind: 'publish' | 'all' | 'people', units: number): void {
    if (!limits.take(portal, kind, units)) {
      throw new Refusal(429, 'rate', 'Слишком много вызовов: портал исчерпал свою долю')
    }
  }

  function sign(portal: string, user: unknown, seconds: unknown, claims: object): string {
    const now = Math.floor(Date.now() / 1000)
    const body = `${JWT_HEADER}.${encoded({
      sub: personOf(portal, user),
      iss: ISSUER,
      aud: AUDIENCE,
      iat: now,
      exp: now + secondsOf(seconds),
      ...claims,
    })}`
    return `${body}.${new Bun.CryptoHasher('sha256', tokenSecret).update(body).digest('base64url')}`
  }

  /** `item/claims/*` as the records of the kind that are open. When it is not known which, or they are too many for a call, everybody hears. */
  async function channelsOf(area: string, circles: readonly Circle[]): Promise<string[]> {
    const channels = circles.filter((circle) => !isOpenItems(circle)).map((circle) => channelOf(area, circle))
    if (channels.length === circles.length) return channels
    const open = await withDeadline(audience.open(area), OPEN_MS)
    const prefixes = circles
      .filter((circle) => isOpenItems(circle))
      .map((circle) => channelOf(area, circle).slice(0, -1))
    const found =
      open === EXPIRED ? undefined : open?.filter((channel) => prefixes.some((prefix) => channel.startsWith(prefix)))
    if (found === undefined || channels.length + found.length > CIRCLES_MAX) return [channelOf(area, 'all')]
    return [...new Set([...channels, ...found])]
  }

  async function publish(portal: string, { messages }: Fields): Promise<GateCalls['publish']['answer']> {
    const deadline = performance.now() + GATE_MS
    if (!Array.isArray(messages)) throw malformed('messages: нужен список сообщений')
    if (messages.length > MESSAGES_MAX) throw tooMuch(`messages: можно не больше ${String(MESSAGES_MAX)} за вызов`)
    let asked = 0
    const wanted = messages.map((message: unknown) => {
      if (!isFields(message)) throw malformed('messages: нужен список сообщений')
      const { to, key, portal: area = portal } = message
      if (typeof area !== 'string' || (area !== portal && !pairs.has(`${portal}>${area}`))) {
        throw new Refusal(403, 'pair', 'В этот портал отсюда писать нельзя')
      }
      if (key !== undefined && (typeof key !== 'string' || key === '' || key.length > KEY_MAX)) {
        throw malformed(`key: нужна строка до ${String(KEY_MAX)} знаков`)
      }
      const circles = [...new Set(circlesOf(to, 'to', CIRCLES_MAX, isAddress))]
      if (circles.length === 0) throw malformed('to: нужен хотя бы один круг')
      asked += circles.length
      const own = frameOf(message.frame)
      if (circles.some((circle) => isOpenItems(circle)) && 'd' in own.frame && own.frame.d !== undefined) {
        throw malformed('to: «item/…/*» только для отметки без данных: её может услышать весь портал')
      }
      return {
        area,
        circles,
        ...own,
        /* With the name of the sender: with a pair two portals write to one channel, and their keys must not meet. */
        key: key === undefined ? undefined : `${portal} ${key}`,
        /* A long list comes in parts under one key. */
        name: key === undefined ? undefined : `${portal} ${area} ${key} ${Bun.hash(circles.join(' ')).toString(36)}`,
      }
    })
    if (asked > CIRCLES_MAX)
      throw tooMuch(`to: кругов ${String(asked)}, а можно не больше ${String(CIRCLES_MAX)} за вызов`)
    /* Who has a record open is the dearest question: not for a portal that has used up its share. */
    if (wanted.some(({ circles }) => circles.some((circle) => isOpenItems(circle)))) take(portal, 'publish', 0)
    const addressed = await Promise.all(
      wanted.map(async ({ area, circles, ...message }) => ({
        ...message,
        area,
        channels: await channelsOf(area, circles),
      })),
    )
    /* Nobody has a record of the kind open. */
    const plan = addressed.filter(({ channels }) => channels.length > 0)
    if (plan.length === 0) return { published: addressed.map(() => positionOf()) }
    const units = plan.reduce((sum, { channels }) => sum + channels.length, 0)

    const isToAll = plan.every(({ channels }) => channels.length === 1 && channels[0]!.startsWith('all:'))
    const kind = isToAll ? 'all' : 'publish'
    take(portal, kind, 0)
    const heard = await Promise.all(plan.map(({ area, channels }) => audience.hear(area, channels)))
    const isAgain = plan.map(({ name }) => name !== undefined && limits.isPaid(name))
    const price = plan.reduce(
      (sum, { channels }, index) =>
        sum + (isAgain[index] ? channels.length * LIGHT : channels.length + (heard[index] ?? 0) / HEARD_PER_UNIT),
      0,
    )
    const publications = plan.flatMap(({ channels, payload, key }, index) =>
      isAgain[index]
        ? []
        : channels.map((channel) => ({ channel, payload, hasHistory: hasHistory(channel), hasKey: key !== undefined })),
    )
    /* The memory first: whoever is refused for it has not paid with the rate. */
    take(portal, kind, 0)
    if (!limits.keep(portal, publications, isToAll)) {
      throw new Refusal(429, 'memory', 'Слишком много сообщений за пять минут: история не вмещает их')
    }
    take(portal, kind, price)
    for (const { name } of plan) if (name !== undefined) limits.pay(name)

    const commands = plan.map(({ channels, frame, key }, index) => ({
      broadcast: {
        channels,
        data: frame.t === '@pass' ? frame : { ...frame, n: heard[index] },
        idempotency_key: key,
      },
    }))
    let written = 0
    try {
      const replies = await centrifugo.batch(commands, { deadline })
      const positions = replies.map(({ broadcast }): Position | false => {
        const done = broadcast?.responses.filter(({ error }) => error === undefined) ?? []
        written += done.length
        return done.length > 0 && done.length === broadcast?.responses.length && positionOf(done[0]?.result)
      })
      const places = positions.values()
      return { published: addressed.map(({ channels }) => (channels.length > 0 ? places.next().value! : positionOf())) }
    } finally {
      metrics.count('published', { portal }, written)
      metrics.count('lost', { portal }, units - written)
    }
  }

  const calls: { [Name in Call]: (portal: string, body: Fields) => Promise<GateCalls[Name]['answer']> } = {
    publish,
    async token(portal, { user, circles, seconds, isVisit = false }) {
      take(portal, 'people', LIGHT)
      if (typeof isVisit !== 'boolean') throw malformed('isVisit: нужно true или false')
      const joined = circlesOf(circles, 'circles', JOINED_MAX)
      if (joined.some((circle) => circle.startsWith('item/'))) throw malformed('circles: в «item» входит сама вкладка')
      const channels = joined.map((circle) => channelOf(portal, circle))
      if (isVisit) channels.push(`${VISIT}:${personOf(portal, user)}`)
      return { token: sign(portal, user, seconds, { channels }) }
    },
    async itemToken(portal, { user, circle, seconds }) {
      take(portal, 'people', LIGHT)
      if (!isCircle(circle) || !circle.startsWith('item/')) throw malformed('circle: нужен круг «item/…»')
      const channel = channelOf(portal, circle)
      return { token: sign(portal, user, seconds, { channel }), channel }
    },
    async positions(portal, { circles }) {
      const asked = circlesOf(circles, 'circles', JOINED_MAX).filter((circle) => hasHistory(circle))
      take(portal, 'people', asked.length * LIGHT)
      const positions: Partial<Record<Circle, Position>> = {}
      if (asked.length === 0) return { positions }
      const replies = await centrifugo.batch(
        asked.map((circle) => ({ history: { channel: channelOf(portal, circle) } })),
        /* The page has gone on without them. */
        { deadline: performance.now() + ATTEMPT_MS },
      )
      for (const [index, circle] of asked.entries()) {
        const history = replies[index]?.history
        if (history !== undefined) positions[circle] = positionOf(history)
      }
      return { positions }
    },
    async present(portal, { user }) {
      const person = personOf(portal, user)
      take(portal, 'people', LIGHT)
      const { counts, isWhole } = await audience.now(portal)
      const isPresent = (counts.get(`user:${person}`) ?? 0) > (counts.get(`${VISIT}:${person}`) ?? 0)
      /* A tab that is seen is there, whoever is missing in the count. One that is not seen may be on a node not heard. */
      if (!isPresent && !isWhole) throw new Unreachable('present')
      return { isPresent }
    },
    async disconnect(portal, { user }) {
      const person = personOf(portal, user)
      take(portal, 'people', 1)
      await comeBack(person)
      return { ok: true }
    },
    async move(portal, { user, join, leave }) {
      const person = personOf(portal, user)
      const joined = circlesOf(join, 'join', JOINED_MAX)
      const left = circlesOf(leave, 'leave', JOINED_MAX)
      if (joined.some((circle) => circle.startsWith('item/'))) throw malformed('join: в «item» входит сама вкладка')
      take(portal, 'people', joined.length + left.length + 1)
      const pass: Frame = { t: '@pass' }
      const replies = await centrifugo
        .batch(
          [
            ...joined.map((circle) => ({ subscribe: { user: person, channel: channelOf(portal, circle) } })),
            ...left.map((circle) => ({ unsubscribe: { user: person, channel: channelOf(portal, circle) } })),
            /* It stays in the history too: a tab that was away comes back with the former pass and finds it there. */
            { broadcast: { channels: [`user:${person}`], data: pass } },
          ],
          { isOrdered: true },
        )
        .catch(() => undefined)
      if (replies === undefined || replies.some((reply) => failureOf(reply) !== undefined)) await comeBack(person)
      return { ok: true }
    },
  }

  async function comeBack(person: string): Promise<void> {
    const [reply] = await centrifugo.batch([{ disconnect: { user: person, disconnect: COME_BACK } }])
    if (reply?.error !== undefined) throw new Unreachable('disconnect')
  }

  /** `POST /v1/<call>`. */
  async function answer(request: Request): Promise<Response> {
    let portal = ''
    try {
      portal = portalOf(request)
      const name = new URL(request.url).pathname.slice('/v1/'.length)
      if (request.method !== 'POST' || !Object.hasOwn(calls, name)) throw new Refusal(404, 'path', 'Такого вызова нет')
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked a line above */
      const call = name as Call
      /* Before the body is read: a portal in a loop costs its neighbours as little as can be. */
      if (call !== 'publish') take(portal, 'people', 0)
      else if (Number(request.headers.get('content-length')) > SHORT_BYTES) take(portal, 'publish', 0)
      const body = await bodyOf(request)
      const startedAt = performance.now()
      try {
        return Response.json(await calls[call](portal, body))
      } finally {
        metrics.took({ portal, call }, (performance.now() - startedAt) / 1000)
      }
    } catch (error) {
      if (error instanceof Refusal) {
        metrics.count('refused', { portal, reason: error.reason })
        const headers = error.status === 429 ? { 'retry-after': '1' } : undefined
        return Response.json({ message: error.message }, { status: error.status, headers })
      }
      if (!(error instanceof Unreachable)) console.error('[gate] вызов упал:', error)
      return Response.json({ message: 'Сервер живых сообщений не отвечает' }, { status: 503 })
    }
  }

  return {
    answer,
    /** Has Centrifugo answered once: later its state is told by the calls and by the metric. A failover of Valkey would
     *  otherwise take every gate out of the cluster at once. */
    async isReady(): Promise<boolean> {
      const asked = centrifugo.probe()
      /* A slow one would take the gate out of the cluster by the patience of the probe. */
      if (!hasAnswered) hasAnswered = await asked
      return hasAnswered
    },
    metrics: () => metrics.text({ kept: limits.kept(), isUp: centrifugo.isUp() }),
  }
}
