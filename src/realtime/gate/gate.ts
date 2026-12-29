/* THE GATE between the portals and the only API key of Centrifugo. Every channel and every person is put into the area of the
   portal whose key came with the call, so there is no way to say another portal's name except the list of pairs. */

import { timingSafeEqual } from 'node:crypto'

import { EXPIRED, withDeadline } from '../../server/deadline.ts'
import { ATTEMPT_MS, GATE_MS, WAIT_MS } from '../patience.ts'
import {
  channelOf,
  CIRCLES_MAX,
  type Circle,
  type Frame,
  type GateCalls,
  isCircle,
  isOpenItems,
  isStream,
  JOIN_SECONDS,
  MESSAGE_BYTES_MAX,
  type Position,
  QUERIES,
  STREAM_BYTES_MAX,
} from '../protocol.ts'
import { createAudience } from './audience.ts'
import { createCentrifugo, failureOf, type Reply, Unreachable } from './centrifugo.ts'
import { createResync } from './engine.ts'
import { createLimits, HEARD_PER_UNIT } from './limits.ts'
import { createMetrics, createPeaks } from './metrics.ts'
import type { Settings } from './settings.ts'

const BODY_BYTES_MAX = 1024 * 1024
const MESSAGES_MAX = 100
/* Together with the open `item` they stay under `channel_limit` of `centrifugo.json`. */
const JOINED_MAX = 200
const TOPIC_MAX = 100
const UNKNOWN_CHANNEL = 102
/* With what stands around the data. */
const FRAME_BYTES_MAX = STREAM_BYTES_MAX + 1024
const KEY_MAX = 200
/* What a mark may have at most; a frame of a stream is dearer by a unit for each. */
const FRAME_UNIT = MESSAGE_BYTES_MAX
const MARK_MAX = 64
const PASS_SECONDS_MAX = 3600

/* A pass is a signature, a position is one read, and so is a circle of a message said again. */
const LIGHT = 0.1

/* Read even when the portal has used up its share: it may be to everybody. A hundred marks fit. */
const SHORT_BYTES = 16 * 1024
/* Longer bodies under way at one moment, of a portal and of all: each is there several times over while Centrifugo is waited for, and a pod has
   128 MiB. */
const UNDER_WAY_MAX = { own: 6 * 1024 * 1024, all: 12 * 1024 * 1024 }

/* Whoever has a record open is found within half the time of the call; the other half is for the message. */
const OPEN_MS = GATE_MS / 2

/* Beside `user:` in a pass of an "enter as" visit: the visitor hears all, and `present` can take him off. */
const VISIT = 'visit'

/* A word of changed rights this long before they were read is still doubted: the call was on its way, perhaps twice, and another gate has a
   clock of its own. It costs the portal one more reading, just after rights have changed. */
const DOUBTED_MS = 5_000

/* The SDK comes back after it, drops its pass and its positions and asks for new ones. */
const COME_BACK = { code: 3014, reason: 'new pass' }

/* A message says when it was committed, so that a tab can tell how long the way was: thirteen digits for every tab, and enough so often. */
const STAMP_MS = 10_000
/* What Centrifugo puts around a frame in the socket, without the name of the channel: `{"push":{"channel":"…","pub":{"data":…,"offset":17}}}`. */
const ENVELOPE_BYTES = 58
const SUMS_MAX = 2000

/* Held by the settings of Centrifugo, `client.token`. */
const ISSUER = 'realtime-gate'
const AUDIENCE = 'centrifugo'

/* A pass for the channel of a query may be in the hands of a tab when the right to it goes, and the channel is joined after that. So who has
   lost a circle is taken off its queries again, the last time when no such pass is good any more. */
const CUT_AGAIN_MS = [1_000, 3_000, (JOIN_SECONDS + 1) * 1_000]

type Call = keyof GateCalls
type StreamFrame = Extract<Frame, { seq?: number }>
type Reason = 'key' | 'pair' | 'streams' | 'shape' | 'size' | 'rate' | 'memory' | 'path'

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

function keyOf(value: unknown): string | undefined {
  if (value === undefined || (typeof value === 'string' && value !== '' && value.length <= KEY_MAX)) return value
  throw malformed(`key: нужна строка до ${String(KEY_MAX)} знаков`)
}

function frameOf(value: unknown, max = MESSAGE_BYTES_MAX): { frame: Frame; payload: number } {
  if (!isFields(value) || typeof value.t !== 'string') throw malformed('frame: нужен { t, d }')
  const { t, d, i } = value
  if (t === '@resync' || t === '@pass') return { frame: { t }, payload: t.length }
  if (t === '' || t.length > TOPIC_MAX || t.startsWith('@')) throw malformed('frame.t: такой темы быть не может')
  if (i !== undefined && (typeof i !== 'string' || i.length > MARK_MAX))
    throw malformed('frame.i: нужна короткая строка')
  const frame = { t, d, i }
  const payload = Buffer.byteLength(JSON.stringify(frame))
  if (payload > max) {
    throw tooMuch(`сообщение «${t}» — ${String(payload)} байт, а можно не больше ${String(max)}`)
  }
  return { frame, payload }
}

/* Numbers of transactions are no data of anybody. */
const isBare = (frame: Frame): boolean =>
  !('d' in frame) || frame.d === undefined || (isFields(frame.d) && Object.keys(frame.d).join() === 'at')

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

const isToStream = (message: unknown): boolean =>
  isFields(message) && Array.isArray(message.to) && message.to.some((name) => isStream(name))

const isPosition = (value: unknown): value is Position =>
  isFields(value) && typeof value.offset === 'number' && typeof value.epoch === 'string'

const isAddress = (value: unknown): boolean => isCircle(value) || isOpenItems(value)

const hasHistory = (circle: string): boolean => !/^item[/:]/u.test(circle)

const encoded = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const JWT_HEADER = encoded({ alg: 'HS256', typ: 'JWT' })

export type Gate = ReturnType<typeof createGate>

/** The pass in the hands of a tab is of the former circles. It stays in the history: a tab that was away comes back with it and finds the
 *  word there. */
const dropPass = (person: string) => ({
  broadcast: { channels: [`user:${person}`], data: { t: '@pass', at: Date.now() } satisfies Frame },
})

export function createGate(settings: Settings) {
  const { keys, pairs, tokenSecret } = settings
  const metrics = createMetrics(keys.size)
  const centrifugo = createCentrifugo({ url: settings.centrifugo, apiKey: settings.apiKey, nodes: settings.nodes })
  const all = Array.from(keys.keys(), (portal) => channelOf(portal, 'all'))
  centrifugo.watchEngine(
    createResync(centrifugo, all, () => {
      for (const portal of keys.keys()) metrics.take(portal, [['resyncs engine', [1]]])
    }),
  )
  const audience = createAudience(centrifugo)
  const delivered = createPeaks()
  const passes = createPeaks()
  const stamped = new Map<string, number>()
  const underWay = new Map<string, number>()
  let hasAnswered = false
  const known = [...keys].flatMap(([portal, own]) => own.map((digest) => ({ portal, digest })))
  const limits = createLimits(settings.limits, settings.streams)

  /** Every known key is compared, whichever fits: the time of an answer tells nothing about them. */
  function portalOf(request: Request): string {
    const key = /^Bearer (?<key>\S+)$/u.exec(request.headers.get('authorization') ?? '')?.groups?.key ?? ''
    const given = new Bun.CryptoHasher('sha256').update(key).digest()
    let found: string | undefined
    for (const { portal, digest } of known) if (timingSafeEqual(digest, given)) found = portal
    if (found === undefined) throw new Refusal(401, 'key', 'Такого ключа портала нет')
    return found
  }

  function take(portal: string, kind: 'publish' | 'all' | 'people' | 'stream', units: number): void {
    if (!limits.take(portal, kind, units)) {
      throw new Refusal(429, 'rate', 'Слишком много вызовов: портал исчерпал свою долю')
    }
  }

  /** Room for a body, until the call is over. */
  function hold(portal: string, bytes: number): Disposable {
    const own = underWay.get(portal) ?? 0
    const total = underWay.values().reduce((sum, each) => sum + each, 0)
    if (own + bytes > UNDER_WAY_MAX.own || total + bytes > UNDER_WAY_MAX.all) {
      throw new Refusal(429, 'memory', 'Слишком много длинных вызовов сразу')
    }
    underWay.set(portal, own + bytes)
    return { [Symbol.dispose]: () => void underWay.set(portal, underWay.get(portal)! - bytes) }
  }

  function needStreams(portal: string): void {
    if (!settings.streams.has(portal))
      throw new Refusal(403, 'streams', 'Потоков у этого портала нет: их даёт GATE_STREAMS')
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

  /** What a portal has written, by the kind of the circle; `heard`: connections of each channel. */
  function countWritten(
    portal: string,
    { channels, topic, bytes }: { channels: readonly string[]; topic: string; bytes: number },
    isWritten: (index: number) => boolean,
    heard: ReadonlyMap<string, number> | undefined,
  ): void {
    const kinds = new Map<string, { written: number; delivered: number; bytes: number }>()
    for (const [index, channel] of channels.entries()) {
      if (!isWritten(index)) continue
      const kind = channel.slice(0, channel.indexOf(':'))
      const sum = kinds.get(kind) ?? { written: 0, delivered: 0, bytes: 0 }
      kinds.set(kind, sum)
      const count = heard?.get(channel) ?? 0
      sum.written += 1
      sum.delivered += count
      sum.bytes += count * (bytes + channel.length + ENVELOPE_BYTES)
    }
    for (const [kind, sum] of kinds) {
      metrics.count('gate_published', sum.written, portal, kind, topic)
      metrics.count('gate_delivered', sum.delivered, portal, kind, topic)
      metrics.count('gate_delivered_bytes', sum.bytes, portal, kind, topic)
      delivered.add(portal, sum.delivered)
    }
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

  /** Where the frame `seq` stands: one that was dropped, for a newer one or as said again, is answered with the place of the newest.
   *  `undefined`: nowhere. `last`: what stood last just after. */
  async function placeOf(
    channel: string,
    { seq, k }: Pick<StreamFrame, 'seq' | 'k'>,
    last: Reply | undefined,
  ): Promise<Position | undefined> {
    const isOurs = ({ data }: { data: Record<string, unknown> }): boolean => data.seq === seq && data.k === k
    let history = last?.history
    if (!history?.publications?.some(isOurs)) {
      const [looked] = await centrifugo.batch([{ history: { channel, limit: MESSAGES_MAX, reverse: true } }])
      history = looked?.history
    }
    const found = history?.publications?.find(isOurs)
    return found && positionOf({ offset: found.offset, epoch: history?.epoch })
  }

  /** Frames of streams. Those of one stream go one after another, and none after one that was not written: a hole is seen at once, a frame in
   *  the place of another one is not. */
  async function publishFrames(
    portal: string,
    messages: readonly unknown[],
    patience: unknown = GATE_MS,
  ): Promise<GateCalls['publish']['answer']> {
    needStreams(portal)
    if (typeof patience !== 'number' || !(patience > 0)) throw malformed('patience: нужны миллисекунды')
    const deadline = performance.now() + Math.min(patience, GATE_MS)
    const frames = messages.map((message, at) => {
      if (!isToStream(message) || !isFields(message) || !Array.isArray(message.to) || message.to.length > 1) {
        throw malformed('to: у кадра один поток, и ничего другого в одном вызове с кадрами нет')
      }
      const { to, seq, portal: area = portal } = message
      if (area !== portal) throw new Refusal(403, 'pair', 'В этот портал отсюда писать нельзя')
      if (seq !== undefined && !(typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0)) {
        throw malformed('seq: нужно целое от 1')
      }
      const { frame, payload } = frameOf(message.frame, FRAME_BYTES_MAX)
      const channel = channelOf(portal, to[0])
      /* Two attempts go beside each other. The number keeps them apart as well, and costs Valkey nothing for each frame. */
      const named = keyOf(message.key)
      const key = seq === undefined ? (named ?? crypto.randomUUID()) : undefined
      const k = seq === undefined || named === undefined ? undefined : Bun.hash(named).toString(36)
      return { at, channel, topic: frame.t, data: { ...frame, seq, k }, payload, key, seq }
    })
    take(portal, 'stream', 0)
    if (frames.some(({ key }) => key !== undefined) && !limits.hasRoomForKeys(portal)) {
      throw new Refusal(429, 'memory', 'Слишком много кадров без номера за пять минут: с «seq» места они не занимают')
    }
    if (!frames.every(({ channel }) => limits.hasRoomForName(portal, channel))) {
      throw new Refusal(429, 'memory', 'Слишком много новых потоков за час: каждый занимает место, и когда он кончился')
    }
    /* For the price and the metrics alone: no frame waits for it. */
    const heard = await audience.hear(portal, 0)
    const price = ({ channel, payload }: (typeof frames)[number]): number =>
      1 + Math.floor(payload / FRAME_UNIT) + (heard?.get(channel) ?? 0) / HEARD_PER_UNIT
    take(
      portal,
      'stream',
      frames.reduce((sum, each) => sum + price(each), 0),
    )
    const published = frames.map((): Position | false => false)
    async function write({ at, channel, topic, data, payload, key, seq }: (typeof frames)[number]): Promise<void> {
      const [reply, last] = await centrifugo.batch(
        [
          { publish: { channel, data, idempotency_key: key, version: seq } },
          ...(seq === undefined ? [] : [{ history: { channel, limit: 1, reverse: true } }]),
        ],
        { deadline, isOrdered: true },
      )
      /* No such kind of a channel: Centrifugo runs with the settings of a former version. */
      if (reply?.error?.code === UNKNOWN_CHANNEL) {
        throw new Refusal(403, 'streams', 'Centrifugo не знает потоков: ему нужен новый centrifugo.json')
      }
      if (reply?.publish === undefined) throw new Unreachable('publish')
      const position = seq === undefined ? positionOf(reply.publish) : await placeOf(channel, data, last)
      if (position === undefined) return
      published[at] = position
      const given = limits.keepFrame(portal, channel, position, { payload, hasKey: key !== undefined })
      if (given === undefined) return
      countWritten(portal, { channels: [channel], topic, bytes: payload }, () => true, heard)
      if (given.length === 0) return
      metrics.count('gate_given_up', given.length, portal)
      /* Lost with Centrifugo away: nothing is written then either. */
      void centrifugo.batch(given.map((name) => ({ history_remove: { channel: name } }))).catch(() => {})
    }
    const streams = Map.groupBy(frames, ({ channel }) => channel).values()
    await Promise.all(
      Array.from(streams, async (own) => {
        for (const [index, frame] of own.entries()) {
          try {
            /* oxlint-disable-next-line no-await-in-loop -- one after another */
            await write(frame)
          } catch (error) {
            if (!(error instanceof Unreachable)) throw error
            metrics.count('gate_lost', own.length - index, portal)
            return
          }
        }
      }),
    )
    return { published }
  }

  async function publish(portal: string, { messages, patience }: Fields): Promise<GateCalls['publish']['answer']> {
    const deadline = performance.now() + GATE_MS
    if (!Array.isArray(messages)) throw malformed('messages: нужен список сообщений')
    if (messages.length > MESSAGES_MAX) throw tooMuch(`messages: можно не больше ${String(MESSAGES_MAX)} за вызов`)
    if (messages.some((message) => isToStream(message))) return publishFrames(portal, messages, patience)
    let asked = 0
    const wanted = messages.map((message: unknown) => {
      if (!isFields(message)) throw malformed('messages: нужен список сообщений')
      const { to, portal: area = portal, age = 0 } = message
      if (typeof area !== 'string' || (area !== portal && !pairs.has(`${portal}>${area}`))) {
        throw new Refusal(403, 'pair', 'В этот портал отсюда писать нельзя')
      }
      const key = keyOf(message.key)
      if (typeof age !== 'number' || !(age >= 0)) throw malformed('age: нужны миллисекунды')
      const circles = [...new Set(circlesOf(to, 'to', CIRCLES_MAX, isAddress))]
      if (circles.length === 0) throw malformed('to: нужен хотя бы один круг')
      asked += circles.length
      const own = frameOf(message.frame)
      if (circles.some((circle) => isOpenItems(circle)) && !isBare(own.frame)) {
        throw malformed('to: «item/…/*» только для отметки без данных: её может услышать весь портал')
      }
      return {
        area,
        circles,
        age,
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

    const isToAll = plan.every(({ channels }) => channels.length === 1 && channels[0]!.startsWith('all:'))
    const kind = isToAll ? 'all' : 'publish'
    take(portal, kind, 0)
    const heard = await Promise.all(
      plan.map(async ({ area, channels }) => {
        const counts = await audience.hear(area)
        return { counts, n: counts && channels.reduce((sum, channel) => sum + (counts.get(channel) ?? 0), 0) }
      }),
    )
    const isAgain = plan.map(({ name }) => name !== undefined && limits.isPaid(name))
    const price = plan.reduce(
      (sum, { channels }, index) =>
        sum + (isAgain[index] ? channels.length * LIGHT : channels.length + (heard[index]!.n ?? 0) / HEARD_PER_UNIT),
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

    const commands = plan.map(({ area, channels, frame, key, age }, index) => {
      const { n } = heard[index]!
      const isStamped = n !== undefined && n > 0 && !frame.t.startsWith('@') && mayStamp(area)
      return {
        broadcast: {
          channels,
          data: frame.t === '@pass' ? frame : { ...frame, n, ...(isStamped && { s: Date.now() - Math.round(age) }) },
          idempotency_key: key,
        },
      }
    })
    const written = plan.map(() => 0)
    try {
      const replies = await centrifugo.batch(commands, { deadline })
      const positions = replies.map(({ broadcast }, index): Position | false => {
        const done = broadcast?.responses.filter(({ error }) => error === undefined) ?? []
        written[index] = done.length
        const { channels, frame, name } = plan[index]!
        if (done.length > 0 && (name === undefined || limits.isFirstWritten(name))) {
          const bytes = Buffer.byteLength(JSON.stringify(commands[index]!.broadcast.data))
          const isWritten = (at: number): boolean => broadcast?.responses[at]?.error === undefined
          countWritten(portal, { channels, topic: frame.t, bytes }, isWritten, heard[index]!.counts)
        }
        return done.length > 0 && done.length === broadcast?.responses.length && positionOf(done[0]?.result)
      })
      const places = positions.values()
      return { published: addressed.map(({ channels }) => (channels.length > 0 ? places.next().value! : positionOf())) }
    } finally {
      for (const [index, { area, channels }] of plan.entries()) {
        const lost = channels.length - written[index]!
        if (lost === 0) continue
        /* Said again by its key it may be lost again: that is one loss. */
        if (!isAgain[index]) metrics.count('gate_lost', lost, portal)
        /* The late ones are what the stamp is for. */
        if ('s' in commands[index]!.broadcast.data) stamped.delete(area)
      }
    }
  }

  /** Where the person stands, and whether his rights may have changed since they were read; nothing while Centrifugo is silent. */
  async function standOf(person: string, { readMs, since }: { readMs: number; since: Position | undefined }) {
    const asking = centrifugo
      .batch([{ history: { channel: `user:${person}`, limit: -1 } }], { deadline: performance.now() + ATTEMPT_MS })
      .catch(() => undefined)
    const replies = await withDeadline(asking, WAIT_MS)
    const history = replies === EXPIRED ? undefined : replies?.[0]?.history
    if (history === undefined) return {}
    const at = positionOf(history)
    const word = history.publications?.findLast(({ data }) => data.t === '@pass')
    const isDoubted = word !== undefined && !(Date.now() - Number(word.data.at) > readMs + DOUBTED_MS)
    const isStale = since ? since.epoch !== at.epoch || (word?.offset ?? 0) > since.offset : isDoubted
    return { at, ...(isStale && { isStale }) }
  }

  function mayStamp(portal: string): boolean {
    const now = performance.now()
    if (now - (stamped.get(portal) ?? -Infinity) < STAMP_MS) return false
    stamped.set(portal, now)
    return true
  }

  const calls: { [Name in Call]: (portal: string, body: Fields) => Promise<GateCalls[Name]['answer']> } = {
    publish,
    async token(portal, { user, circles, seconds, isVisit = false, readMs, since }) {
      take(portal, 'people', LIGHT)
      if (typeof isVisit !== 'boolean') throw malformed('isVisit: нужно true или false')
      if (readMs !== undefined && (typeof readMs !== 'number' || !(readMs >= 0)))
        throw malformed('readMs: нужны миллисекунды')
      if (since !== undefined && !isPosition(since)) throw malformed('since: нужно место в круге, { offset, epoch }')
      const joined = circlesOf(circles, 'circles', JOINED_MAX)
      if (joined.some((circle) => circle.startsWith('item/'))) throw malformed('circles: в «item» входит сама вкладка')
      const channels = joined.map((circle) => channelOf(portal, circle))
      if (isVisit) channels.push(`${VISIT}:${personOf(portal, user)}`)
      passes.add(portal, 1)
      const token = sign(portal, user, seconds, { channels })
      if (readMs === undefined && since === undefined) return { token }
      return { token, ...(await standOf(personOf(portal, user), { readMs: readMs ?? 0, since })) }
    },
    async itemToken(portal, { user, circle, seconds, joinSeconds }) {
      take(portal, 'people', LIGHT)
      if (isStream(circle)) needStreams(portal)
      else if (!isCircle(circle) || !circle.startsWith('item/')) {
        throw malformed('circle: нужен круг «item/…» или поток «stream/…»')
      }
      const channel = channelOf(portal, circle)
      if (joinSeconds === undefined) return { token: sign(portal, user, seconds, { channel }), channel }
      if (secondsOf(joinSeconds) > JOIN_SECONDS) throw malformed(`joinSeconds: не больше ${String(JOIN_SECONDS)}`)
      const until = Math.floor(Date.now() / 1000) + secondsOf(seconds)
      return { token: sign(portal, user, joinSeconds, { channel, expire_at: until }), channel }
    },
    async listeners(portal, { circles }) {
      const channels = circlesOf(circles, 'circles', CIRCLES_MAX).map((circle) => channelOf(portal, circle))
      take(portal, 'people', LIGHT)
      const { counts } = await audience.now(portal)
      return { counts: channels.map((channel) => counts.get(channel) ?? 0) }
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
      cutLater(portal, person, undefined, CUT_AGAIN_MS.slice(-1))
      return { ok: true }
    },
    async move(portal, { user, join, leave }) {
      const person = personOf(portal, user)
      const joined = circlesOf(join, 'join', JOINED_MAX)
      const left = circlesOf(leave, 'leave', JOINED_MAX)
      if (joined.some((circle) => circle.startsWith('item/'))) throw malformed('join: в «item» входит сама вкладка')
      take(portal, 'people', joined.length + left.length + 1)
      const replies = await centrifugo
        .batch(
          [
            /* First: whoever joins by the former pass after it sees that it is there, whoever has joined before is moved. */
            dropPass(person),
            ...joined.map((circle) => ({ subscribe: { user: person, channel: channelOf(portal, circle) } })),
            ...left.map((circle) => ({ unsubscribe: { user: person, channel: channelOf(portal, circle) } })),
          ],
          { isOrdered: true },
        )
        .catch(() => undefined)
      const isCut =
        left.length === 0 ||
        (await cut(portal, person, left).then(
          () => true,
          () => false,
        ))
      if (!isCut || replies === undefined || replies.some((reply) => failureOf(reply) !== undefined)) {
        await comeBack(person)
      }
      if (left.length > 0) cutLater(portal, person, left, CUT_AGAIN_MS)
      return { ok: true }
    },
    /* No more words of its shape than that: a wrong sum is left out, and the portal goes on. */
    stats(portal, { sums }) {
      if (!Array.isArray(sums)) throw malformed('sums: нужен список')
      if (sums.length > SUMS_MAX) throw tooMuch(`sums: можно не больше ${String(SUMS_MAX)} за вызов`)
      take(portal, 'people', LIGHT)
      metrics.take(portal, sums)
      return Promise.resolve({ ok: true })
    },
  }

  /** Takes the person off the channels of the queries under these circles, or of all. */
  async function cut(portal: string, person: string, circles: readonly Circle[] | undefined): Promise<void> {
    const prefixes = (circles ?? ['']).map((circle) => `item:${portal}.${QUERIES}/${circle && `${circle}/`}`)
    const { counts } = await audience.now(portal)
    const channels = [...counts.keys()].filter((channel) => prefixes.some((prefix) => channel.startsWith(prefix)))
    if (channels.length > 0) {
      await centrifugo.batch(channels.map((channel) => ({ unsubscribe: { user: person, channel } })))
    }
  }

  function cutLater(portal: string, person: string, circles: readonly Circle[] | undefined, after: readonly number[]) {
    /* Centrifugo that is silent now has told of it already, and the membership itself ends in a minute. */
    for (const ms of after) setTimeout(() => void cut(portal, person, circles).catch(() => {}), ms).unref()
  }

  async function comeBack(person: string): Promise<void> {
    const replies = await centrifugo.batch(
      [dropPass(person), { disconnect: { user: person, disconnect: COME_BACK } }],
      { isOrdered: true },
    )
    if (replies.some((reply) => failureOf(reply) !== undefined)) throw new Unreachable('disconnect')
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
      else if (Number(request.headers.get('content-length')) > SHORT_BYTES) {
        take(portal, settings.streams.has(portal) && limits.take(portal, 'stream', 0) ? 'stream' : 'publish', 0)
      }
      /* One that does not say how long it is may be as long as can be. */
      const said = request.headers.get('content-length')
      const bytes = Math.min(said === null ? BODY_BYTES_MAX : Number(said), BODY_BYTES_MAX)
      using room = new DisposableStack()
      if (bytes > SHORT_BYTES) room.use(hold(portal, bytes))
      const body = await bodyOf(request)
      const startedAt = performance.now()
      try {
        return Response.json(await calls[call](portal, body))
      } finally {
        metrics.took(portal, call === 'publish' ? 'publish' : 'other', (performance.now() - startedAt) / 1000)
      }
    } catch (error) {
      if (error instanceof Refusal) {
        metrics.count('gate_refused', 1, portal, error.reason)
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
    async metrics(): Promise<string> {
      const everybody = await audience.everybody()
      /* A portal nobody is in has a zero, and not a gap. */
      const shown = everybody
        ? Array.from(keys.keys(), (portal) => ({ portal, ...(everybody.get(portal) ?? { sockets: 0, people: 0 }) }))
        : []
      return metrics.text(
        [
          {
            name: 'gate_kept_bytes',
            help: 'What the publications of five minutes take in Valkey, by the count of this process.',
            values: limits.kept(),
          },
          {
            name: 'gate_streams_bytes',
            help: 'What the histories of streams take in Valkey, by the count of this process.',
            values: limits.keptFrames(),
          },
          {
            name: 'gate_sockets',
            help: 'Open connections of tabs, by the list of Centrifugo: the same number at every gate.',
            values: shown.map(({ portal, sockets }) => [portal, sockets]),
          },
          {
            name: 'gate_people',
            help: 'People with a connection, by the list of Centrifugo: the same number at every gate.',
            values: shown.map(({ portal, people }) => [portal, people]),
          },
          {
            name: 'gate_delivered_peak',
            help: 'Deliveries of the busiest second of the last minute.',
            values: delivered.all(),
          },
          {
            name: 'gate_passes_peak',
            help: 'Passes given in the busiest second of the last minute.',
            values: passes.all(),
          },
        ],
        centrifugo.isUp(),
      )
    },
  }
}
