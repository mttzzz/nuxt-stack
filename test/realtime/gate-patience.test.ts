import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { createGate } from '../../src/realtime/gate/gate.ts'
import { createLimits } from '../../src/realtime/gate/limits.ts'
import { readSettings } from '../../src/realtime/gate/settings.ts'
import {
  ATTEMPT_MS,
  CALL_MS,
  DELIVER_MS,
  GATE_MS,
  PASS_HELD_MS,
  PASS_MS,
  QUESTION_MS,
  WAIT_MS,
} from '../../src/realtime/patience.ts'

/* Slowness must not make work, and a call over a limit must not take the rest with it. Centrifugo is one that answers as late as the test says,
   the real one is in gate-slow.test.ts. */

const said = spyOn(console, 'error').mockImplementation(() => {})
const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
  said.mockClear()
})

interface Command {
  broadcast?: { channels: string[]; idempotency_key?: string }
  channels?: object
  publish?: { channel: string; data: { d: string }; idempotency_key?: string }
  history?: { channel: string }
}

function start({ delay = 0, limits = '', streams = '' } = {}) {
  const state = { delay, isCountSilent: false, isRefusing: false, refused: '', hasNoStreams: false }
  const frames: string[] = []
  const keys: (string | undefined)[] = []
  /** The last frame of each stream. */
  const last = new Map<string, { offset: number; data: object }>()
  const written = new Map<string, number>()
  const batches: Command[][] = []
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const { commands = [] } = (await request.json()) as { commands?: Command[] }
      batches.push(commands)
      const replies = commands.map(({ broadcast, channels, publish, history }) => {
        if (publish) {
          if (state.hasNoStreams) return { error: { code: 102, message: 'unknown channel' } }
          if (publish.data.d === state.refused) return { error: { code: 100, message: 'internal server error' } }
          frames.push(publish.data.d)
          keys.push(publish.idempotency_key)
          last.set(publish.channel, { offset: frames.length, data: publish.data })
          return { publish: { offset: frames.length, epoch: 'e' } }
        }
        const found = last.get(history?.channel ?? '')
        if (found) return { history: { offset: found.offset, epoch: 'e', publications: [found] } }
        if (channels) return { channels: { channels: { 'all:my-app': { num_clients: 2_000 } } } }
        if (!broadcast) return { info: { nodes: [1] }, history: { offset: 1, epoch: 'e' } }
        const responses = broadcast.channels.map((channel) => {
          if (state.isRefusing) return { error: { code: 100, message: 'internal server error' } }
          const name = `${channel} ${broadcast.idempotency_key ?? crypto.randomUUID()}`
          written.set(name, 1)
          return { result: { offset: 1, epoch: 'e' } }
        })
        return { broadcast: { responses } }
      })
      const isCount = commands.some(({ channels }) => channels)
      await Bun.sleep(isCount && state.isCountSilent ? 60_000 : state.delay)
      return Response.json({ replies })
    },
  })
  stops.push(() => server.stop(true))
  const gate = createGate(
    readSettings({
      GATE_CENTRIFUGO_URL: server.url.href,
      GATE_CENTRIFUGO_KEY: 'c'.repeat(32),
      GATE_CENTRIFUGO_NODES: '1',
      GATE_TOKEN_SECRET: 't'.repeat(32),
      GATE_KEY_MY_APP: new Bun.CryptoHasher('sha256').update('key').digest('hex'),
      GATE_KEY_OTHER: new Bun.CryptoHasher('sha256').update('other').digest('hex'),
      GATE_LIMITS: limits,
      GATE_STREAMS: streams,
    }),
  )
  async function post(body: object, key = 'key') {
    const text = JSON.stringify(body)
    const answer = await gate.answer(
      new Request('http://gate/v1/publish', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-length': String(text.length) },
        body: text,
      }),
    )
    return { status: answer.status, body: await answer.json() }
  }
  const publish = async (to: readonly string[], key: string = crypto.randomUUID(), pad = ''): Promise<number> =>
    (await post({ messages: [{ to, frame: { t: 'claims' }, key }], pad })).status
  const sent = (): number => batches.filter((commands) => commands.some(({ broadcast }) => broadcast)).length
  return { gate, state, post, publish, frames, keys, written, sent, counted: () => batches.length - sent() }
}

const people = (count: number, from = 0): string[] => Array.from({ length: count }, (_, id) => `user/${from + id}`)

describe('time', () => {
  test('whoever waits is more patient than the one it waits for, with room for the way between them', () => {
    const order = [WAIT_MS, ATTEMPT_MS, QUESTION_MS, GATE_MS, CALL_MS, DELIVER_MS, PASS_MS, PASS_HELD_MS]
    expect(order).toEqual(order.toSorted((one, other) => one - other))
    expect(CALL_MS - GATE_MS).toBeGreaterThanOrEqual(300)
    /* What the reader does when there was no room: `deliver`, and a call more. */
    expect(PASS_MS).toBeGreaterThanOrEqual(DELIVER_MS + CALL_MS)
    expect(PASS_HELD_MS - PASS_MS).toBeGreaterThanOrEqual(1_000)
  })

  test('Centrifugo is silent: the gate gives up before the portal does, and then asks once', async () => {
    const { publish, sent } = start({ delay: 60_000 })
    const startedAt = performance.now()
    expect(await publish(['group/a'])).toBe(503)
    expect(performance.now() - startedAt).toBeWithin(GATE_MS - 50, CALL_MS - 300)
    const first = sent()
    expect(await publish(['group/a'])).toBe(503)
    expect(sent() - first).toBe(1)
  })

  test('answers after 450 ms: once the gate knows, a call is one request, and the list of who is there is not asked for by each', async () => {
    const { publish, sent, counted, written } = start({ delay: 450 })
    for (let at = 0; at < 5; at += 1) expect(await publish(['group/a'], `k${at}`)).toBe(200)
    expect(written.size).toBe(5)
    expect(sent()).toBeLessThanOrEqual(6)
    expect(counted()).toBeLessThanOrEqual(2)
  })

  test('nobody can say who is there: that holds the first message, not each', async () => {
    const { state, publish, counted } = start()
    state.isCountSilent = true
    expect(await publish(['group/a'])).toBe(200)
    const startedAt = performance.now()
    for (let at = 0; at < 5; at += 1) expect(await publish(['group/a'])).toBe(200)
    expect(performance.now() - startedAt).toBeLessThan(200)
    expect(counted()).toBe(1)
  })

  test('answers after 1.5 s: late is not lost', async () => {
    const { publish, written } = start({ delay: 1_500 })
    expect(await publish(['group/a'], 'k')).toBe(200)
    expect(written.size).toBe(1)
  })

  test('one that was silent and has become slow is found alive by the probe, which holds nobody', async () => {
    const { gate, state, publish } = start()
    expect(await gate.isReady()).toBe(true)
    state.delay = 60_000
    expect(await publish(['group/a'])).toBe(503)
    state.delay = 900
    const startedAt = performance.now()
    expect(await gate.isReady()).toBe(true)
    expect(performance.now() - startedAt).toBeLessThan(100)
    await Bun.sleep(1_000)
    expect(await publish(['group/a'])).toBe(200)
  })
})

describe('a share that is used up', () => {
  test('of the rate: what goes to everybody still gets through, whatever else is refused', async () => {
    const { publish } = start()
    /* A bulk of 2,000 circles is two calls and passes at once; the third one in a row does not. */
    const statuses: number[] = []
    for (let at = 0; at < 8; at += 1) statuses.push(await publish(people(1_000)))
    expect(statuses.slice(0, 4)).toEqual([200, 200, 200, 200])
    expect(statuses.at(-1)).toBe(429)
    expect(await publish(['group/a'])).toBe(429)
    expect(await publish(['all'])).toBe(200)
    /* A long body is not even read. */
    expect(await publish(['all'], 'long', 'x'.repeat(20_000))).toBe(429)
  })

  test('of the memory: everybody and the small changes get through', async () => {
    const { publish } = start({ limits: 'my-app:kept=1 my-app:rate=100000' })
    const statuses: number[] = []
    for (let at = 0; at < 6; at += 1) statuses.push(await publish(people(100, at * 100)))
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429])
    let small = 0
    while ((await publish([`group/${small}`])) === 200) small += 1
    expect(small).toBeGreaterThan(50)
    expect(await publish(['all'])).toBe(200)
  })

  test('a call that comes again by its key is paid for once, a part of the same list under that key by itself', async () => {
    const { gate, publish } = start()
    const kept = async (): Promise<number> => {
      const text = await Promise.resolve(gate.metrics())
      return Number(/kept_bytes\{[^}]*\} (?<bytes>\d+)/u.exec(text)?.groups?.bytes)
    }
    expect(await publish(people(1_000), 'k')).toBe(200)
    const once = await kept()
    for (let at = 0; at < 20; at += 1) expect(await publish(people(1_000), 'k')).toBe(200)
    expect(await kept()).toBe(once)
    expect(await publish(people(1_000, 1_000), 'k')).toBe(200)
    expect(await kept()).toBeGreaterThan(1.9 * once)
  })

  test('refused for the memory, it is not paid with the rate', async () => {
    const { publish } = start({ limits: 'my-app:kept=1 my-app:rate=100' })
    expect(await publish(people(1_000))).toBe(429)
    expect(await publish(people(50))).toBe(200)
  })

  /* A portal of 2,000 people whose import touches the list of each of them. */
  test('the memory of a portal holds a bulk to 2,000 circles every forty seconds', () => {
    const limits = createLimits()
    const calls = [people(1_000), people(1_000, 1_000)].map((circles) =>
      circles.map((channel) => ({ channel, payload: 20, hasHistory: true, hasKey: true })),
    )
    let bulks = 0
    while (calls.every((call) => limits.keep('my-app', call))) bulks += 1
    expect(bulks).toBeGreaterThanOrEqual(8)
    expect(limits.keep('my-app', calls[0]!.slice(0, 10))).toBe(true)
  })
})

describe('frames of a stream', () => {
  const frame = (d: string, rest: object = {}) => ({ to: ['stream/1'], frame: { t: 'frame', d }, ...rest })

  test('nothing is written after one that was not: a hole is seen, a frame in its place is not', async () => {
    const { state, post, frames } = start({ streams: 'my-app:1' })
    state.refused = 'b'
    const messages = [...['a', 'b', 'c'].map((d) => frame(d)), { ...frame('z'), to: ['stream/2'] }]
    const { body } = await post({ messages, patience: 300 })
    expect(body.published.map(Boolean)).toEqual([true, false, false, true])
    expect(frames.toSorted()).toEqual(['a', 'z'])
  })

  test('two attempts beside each other are of one frame, though the caller has given it no name', async () => {
    const { state, post, keys } = start({ streams: 'my-app:1' })
    state.delay = 600
    expect((await post({ messages: [frame('a')] })).status).toBe(200)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBeString()
    expect(keys[1]).toBe(keys[0])
  })

  test('the caller says how long he waits, and nobody waits for the list of who is there', async () => {
    const { state, post } = start({ streams: 'my-app:1' })
    state.isCountSilent = true
    const startedAt = performance.now()
    expect((await post({ messages: [frame('a')] })).body.published).toEqual([{ offset: 1, epoch: 'e' }])
    expect(performance.now() - startedAt).toBeLessThan(200)
    state.delay = 60_000
    const from = performance.now()
    expect((await post({ messages: [frame('a')], patience: 850 })).body).toEqual({ published: [false] })
    expect(performance.now() - from).toBeWithin(800, 950)
  })

  test('marks that have used up their share do not stop a long frame, nor frames a mark', async () => {
    const { publish, post } = start({ streams: 'my-app:1' })
    while ((await publish(people(1_000))) === 200);
    expect((await post({ messages: [frame('x'.repeat(20_000))] })).status).toBe(200)
    const other = start({ streams: 'my-app:1' })
    while ((await other.post({ messages: [frame('x'.repeat(250_000), { seq: 1 })] })).status === 200);
    expect(await other.publish(['group/a'])).toBe(200)
  })

  test('more long frames at once than the memory of a pod holds are not even read, and a neighbour has his room', async () => {
    const { state, post } = start({ streams: 'my-app:16 other:16' })
    state.delay = 300
    const long = { messages: [frame('x'.repeat(250_000), { seq: 1 })] }
    const many = Array.from({ length: 100 }, () => post(long))
    const [neighbour, ...statuses] = await Promise.all([post(long, 'other'), ...many])
    expect(neighbour.status).toBe(200)
    expect(statuses.filter(({ status }) => status === 200)).toHaveLength(25)
    expect(statuses.filter(({ status }) => status === 429)).toHaveLength(75)
    expect((await post(long)).status).toBe(200)
  })

  test('Centrifugo that does not know streams yet: refused as by a gate that has none', async () => {
    const { state, post } = start({ streams: 'my-app:1' })
    state.hasNoStreams = true
    expect((await post({ messages: [frame('a')] })).status).toBe(403)
  })

  test('new names without an end are refused; the streams that are there go on, and so do the marks', async () => {
    const { post, publish } = start({ streams: 'my-app:1', limits: 'my-app:rate=100000' })
    const named = (from: number) =>
      Array.from({ length: 100 }, (_, at) => ({ ...frame('a', { seq: 1 }), to: [`stream/n${String(from + at)}`] }))
    let names = 0
    while (names < 50_000 && (await post({ messages: named(names) })).status === 200) names += 100
    /* 240 bytes of each are in Valkey for an hour. */
    expect(names).toBeWithin(1_000, 1_300)
    expect((await post({ messages: [{ ...frame('b', { seq: 2 }), to: ['stream/n7'] }] })).status).toBe(200)
    expect(await publish(['group/a'])).toBe(200)
  })

  test('without numbers they are refused when their keys fill half of the share, with them they are not', async () => {
    const { post } = start({ streams: 'my-app:1' })
    const hundred = Array.from({ length: 100 }, () => frame('a'))
    let written = 0
    while ((await post({ messages: hundred })).status === 200) written += 100
    expect(written).toBeWithin(2_500, 3_000)
    expect((await post({ messages: [frame('a', { seq: 1 })] })).status).toBe(200)
  })
})

test('the metrics: a repeat by its key is neither a second publication nor a second loss, whatever became of the first', async () => {
  const { gate, state, publish } = start({ streams: 'my-app:1' })
  const seen = async (name: string): Promise<number> => {
    const line = new RegExp(`^realtime_gate_${name}_total\\{portal="my-app"[^}]*\\} (?<n>\\d+)$`, 'mu')
    return Number(line.exec(await gate.metrics())?.groups?.n ?? 0)
  }
  const now = async (): Promise<number[]> => [await seen('published'), await seen('delivered'), await seen('lost')]
  /* The answer was lost on the way, and it comes again. */
  await publish(['all'], 'k1')
  await publish(['all'], 'k1')
  expect(await now()).toEqual([1, 2_000, 0])
  state.isRefusing = true
  await publish(['group/a', 'group/b'], 'k2')
  await publish(['group/a', 'group/b'], 'k2')
  expect(await now()).toEqual([1, 2_000, 2])
  state.isRefusing = false
  await publish(['group/a', 'group/b'], 'k2')
  await publish(['group/a', 'group/b'], 'k2')
  expect((await now())[2]).toBe(2)
  const text = await gate.metrics()
  expect(text).toMatch(/^realtime_gate_published_total\{portal="my-app",kind="group",topic="claims"\} 2$/mu)
})
