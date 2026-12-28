/* THE GATE between the portals and the only API key of Centrifugo. Every channel and every person is put into the area of the
   portal whose key came with the call, so there is no way to say another portal's name except the list of pairs. */

import { randomUUID, timingSafeEqual } from 'node:crypto'

import {
  channelOf,
  type Circle,
  type Frame,
  type GateCalls,
  isCircle,
  MESSAGE_BYTES_MAX,
  type Position,
} from '../protocol.ts'
import { createAudience } from './audience.ts'
import { createCentrifugo, failureOf, Unreachable } from './centrifugo.ts'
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
const PASS_SECONDS_MAX = 3600

/* What Centrifugo and Valkey do for a call, in publications: one for each channel, and one for every 50 connections that hear it. */
const RATE_PER_SECOND = 1000
const BURST = 5000
const HEARD_PER_UNIT = 50
/* A pass is a signature, a position is one read. */
const LIGHT = 0.1

/* Beside `user:` in a pass of an "enter as" visit: the visitor hears all, and `present` can take him off. */
const VISIT = 'visit'

/* The SDK comes back after it, drops its pass and its positions and asks for new ones. */
const COME_BACK = { code: 3014, reason: 'new pass' }

/* Held by the settings of Centrifugo, `client.token`. */
const ISSUER = 'realtime-gate'
const AUDIENCE = 'centrifugo'

type Call = keyof GateCalls
type Reason = 'key' | 'pair' | 'shape' | 'size' | 'rate' | 'path'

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

function circlesOf(value: unknown, field: string, max: number): Circle[] {
  if (!Array.isArray(value) || !value.every((circle) => isCircle(circle))) {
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

function frameOf(value: unknown): Frame {
  if (!isFields(value) || typeof value.t !== 'string') throw malformed('frame: нужен { t, d }')
  const { t, d } = value
  if (t === '@resync' || t === '@pass') return { t }
  if (t === '' || t.length > TOPIC_MAX || t.startsWith('@')) throw malformed('frame.t: такой темы быть не может')
  const frame = { t, d }
  const bytes = Buffer.byteLength(JSON.stringify(frame))
  if (bytes > MESSAGE_BYTES_MAX) {
    throw tooMuch(`сообщение «${t}» — ${String(bytes)} байт, а можно не больше ${String(MESSAGE_BYTES_MAX)}`)
  }
  return frame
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

const positionOf = (result: Partial<Position> | undefined): Position | undefined =>
  result?.epoch === undefined ? undefined : { offset: result.offset ?? 0, epoch: result.epoch }

const encoded = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const JWT_HEADER = encoded({ alg: 'HS256', typ: 'JWT' })
const digest = (key: string): Buffer => new Bun.CryptoHasher('sha256').update(key).digest()

export type Gate = ReturnType<typeof createGate>

export function createGate(settings: Settings) {
  const { keys, pairs, tokenSecret } = settings
  const centrifugo = createCentrifugo({ url: settings.centrifugo, apiKey: settings.apiKey })
  const audience = createAudience(centrifugo)
  const metrics = createMetrics()
  const digests = [...keys].flatMap(([portal, own]) => own.map((key) => ({ portal, digest: digest(key) })))
  const buckets = new Map<string, { units: number; at: number }>()

  /** Every known key is compared, whichever fits: the time of an answer tells nothing about them. */
  function portalOf(request: Request): string {
    const given = digest(/^Bearer (?<key>\S+)$/u.exec(request.headers.get('authorization') ?? '')?.groups?.key ?? '')
    let found: string | undefined
    for (const known of digests) if (timingSafeEqual(known.digest, given)) found = known.portal
    if (found === undefined) throw new Refusal(401, 'key', 'Такого ключа портала нет')
    return found
  }

  /* Publications have a bucket of their own: a loop that publishes does not leave the people of its portal without passes. */
  function take(portal: string, call: Call, units: number): void {
    const key = call === 'publish' ? portal : `${portal} people`
    const now = performance.now()
    const bucket = buckets.get(key) ?? { units: BURST, at: now }
    bucket.units = Math.min(BURST, bucket.units + ((now - bucket.at) / 1000) * RATE_PER_SECOND)
    bucket.at = now
    buckets.set(key, bucket)
    /* A big call passes when the bucket is not empty and leaves a debt: refused for its size it would never pass. */
    if (bucket.units <= 0) throw new Refusal(429, 'rate', 'Слишком много вызовов: портал исчерпал свою долю')
    bucket.units -= units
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

  async function publish(portal: string, { messages }: Fields): Promise<GateCalls['publish']['answer']> {
    if (!Array.isArray(messages)) throw malformed('messages: нужен список сообщений')
    if (messages.length > MESSAGES_MAX) throw tooMuch(`messages: можно не больше ${String(MESSAGES_MAX)} за вызов`)
    let units = 0
    const plan = messages.map((message: unknown) => {
      if (!isFields(message)) throw malformed('messages: нужен список сообщений')
      const { to, key, portal: area = portal } = message
      if (typeof area !== 'string' || (area !== portal && !pairs.has(`${portal}>${area}`))) {
        throw new Refusal(403, 'pair', 'В этот портал отсюда писать нельзя')
      }
      if (key !== undefined && (typeof key !== 'string' || key === '' || key.length > KEY_MAX)) {
        throw malformed(`key: нужна строка до ${String(KEY_MAX)} знаков`)
      }
      const channels = [...new Set(circlesOf(to, 'to', CIRCLES_MAX).map((circle) => channelOf(area, circle)))]
      if (channels.length === 0) throw malformed('to: нужен хотя бы один круг')
      units += channels.length
      /* With the name of the sender: with a pair two portals write to one channel, and their keys must not meet. A key of our
         own when none is given: a call repeated by the gate itself is not written twice. */
      return {
        area,
        channels,
        frame: frameOf(message.frame),
        key: key === undefined ? randomUUID() : `${portal} ${key}`,
      }
    })
    if (units > CIRCLES_MAX)
      throw tooMuch(`to: кругов ${String(units)}, а можно не больше ${String(CIRCLES_MAX)} за вызов`)
    if (plan.length === 0) return { published: [] }

    const heard = await Promise.all(plan.map(({ area, channels }) => audience.hear(area, channels)))
    take(
      portal,
      'publish',
      heard.reduce<number>((sum, count) => sum + (count ?? 0) / HEARD_PER_UNIT, units),
    )

    const commands = plan.map(({ channels, frame, key }, index) => ({
      broadcast: {
        channels,
        data: frame.t === '@pass' ? frame : { ...frame, n: heard[index] },
        idempotency_key: key,
      },
    }))
    let written = 0
    try {
      const replies = await centrifugo.batch(commands)
      const published = replies.map(({ broadcast }): Position | false => {
        const results = broadcast?.responses.map(({ result }) => positionOf(result)) ?? []
        written += results.filter((position) => position !== undefined).length
        return results.includes(undefined) ? false : (results[0] ?? false)
      })
      return { published }
    } finally {
      metrics.count('published', { portal }, written)
      metrics.count('lost', { portal }, units - written)
    }
  }

  const calls: { [Name in Call]: (portal: string, body: Fields) => Promise<GateCalls[Name]['answer']> } = {
    publish,
    async token(portal, { user, circles, seconds, isVisit = false }) {
      take(portal, 'token', LIGHT)
      if (typeof isVisit !== 'boolean') throw malformed('isVisit: нужно true или false')
      const joined = circlesOf(circles, 'circles', JOINED_MAX)
      if (joined.some((circle) => circle.startsWith('item/'))) throw malformed('circles: в «item» входит сама вкладка')
      const channels = joined.map((circle) => channelOf(portal, circle))
      if (isVisit) channels.push(`${VISIT}:${personOf(portal, user)}`)
      return { token: sign(portal, user, seconds, { channels }) }
    },
    async itemToken(portal, { user, circle, seconds }) {
      take(portal, 'itemToken', LIGHT)
      if (!isCircle(circle) || !circle.startsWith('item/')) throw malformed('circle: нужен круг «item/…»')
      const channel = channelOf(portal, circle)
      return { token: sign(portal, user, seconds, { channel }), channel }
    },
    async positions(portal, { circles }) {
      const asked = circlesOf(circles, 'circles', JOINED_MAX)
      take(portal, 'positions', asked.length * LIGHT)
      const positions: Partial<Record<Circle, Position>> = {}
      if (asked.length === 0) return { positions }
      const replies = await centrifugo.batch(
        asked.map((circle) => ({ history: { channel: channelOf(portal, circle) } })),
      )
      for (const [index, circle] of asked.entries()) {
        const position = positionOf(replies[index]?.history)
        if (position !== undefined) positions[circle] = position
      }
      return { positions }
    },
    async present(portal, { user }) {
      const person = personOf(portal, user)
      take(portal, 'present', LIGHT)
      const counts = await audience.now(portal)
      return { isPresent: (counts.get(`user:${person}`) ?? 0) > (counts.get(`${VISIT}:${person}`) ?? 0) }
    },
    async disconnect(portal, { user }) {
      const person = personOf(portal, user)
      take(portal, 'disconnect', 1)
      await comeBack(person)
      return { ok: true }
    },
    async move(portal, { user, join, leave }) {
      const person = personOf(portal, user)
      const joined = circlesOf(join, 'join', JOINED_MAX)
      const left = circlesOf(leave, 'leave', JOINED_MAX)
      if (joined.some((circle) => circle.startsWith('item/'))) throw malformed('join: в «item» входит сама вкладка')
      take(portal, 'move', joined.length + left.length + 1)
      const pass: Frame = { t: '@pass' }
      const replies = await centrifugo
        .batch(
          [
            ...joined.map((circle) => ({ subscribe: { user: person, channel: channelOf(portal, circle) } })),
            ...left.map((circle) => ({ unsubscribe: { user: person, channel: channelOf(portal, circle) } })),
            /* It stays in the history too: a tab that was away comes back with the former pass and finds it there. */
            { broadcast: { channels: [`user:${person}`], data: pass, idempotency_key: randomUUID() } },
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
      take(portal, call, 0)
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

  return { answer, isReady: () => centrifugo.isReady(), metrics: () => metrics.text() }
}
