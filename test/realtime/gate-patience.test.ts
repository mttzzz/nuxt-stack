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
}

function start({ delay = 0, limits = '' } = {}) {
  const state = { delay, isCountSilent: false, isRefusing: false }
  const written = new Map<string, number>()
  const batches: Command[][] = []
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const { commands = [] } = (await request.json()) as { commands?: Command[] }
      batches.push(commands)
      const replies = commands.map(({ broadcast, channels }) => {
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
      GATE_LIMITS: limits,
    }),
  )
  async function publish(to: readonly string[], key: string = crypto.randomUUID(), pad = ''): Promise<number> {
    const body = JSON.stringify({ messages: [{ to, frame: { t: 'claims' }, key }], pad })
    const { status } = await gate.answer(
      new Request('http://gate/v1/publish', {
        method: 'POST',
        headers: { authorization: 'Bearer key', 'content-length': String(body.length) },
        body,
      }),
    )
    return status
  }
  const sent = (): number => batches.filter((commands) => commands.some(({ broadcast }) => broadcast)).length
  return { gate, state, publish, written, sent, counted: () => batches.length - sent() }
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

test('the metrics: a repeat by its key is neither a second publication nor a second loss, whatever became of the first', async () => {
  const { gate, state, publish } = start()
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
