import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'

import { defineRealtime } from '../../src/realtime/index.ts'
import { ATTEMPT_MS, CALL_MS, GATE_MS, gateFor } from '../../src/realtime/patience.ts'
import { STREAM_BYTES_MAX } from '../../src/realtime/protocol.ts'
import { startFakeGate } from './server-gate.ts'

/* What a portal learns of a frame. The gate is one that answers as the test says; the real one is in `gate-stream.test.ts`. */

let gate: ReturnType<typeof startFakeGate>
const said = [spyOn(console, 'error'), spyOn(console, 'warn'), spyOn(console, 'info')]
beforeAll(() => {
  for (const each of said) each.mockImplementation(() => {})
})
afterAll(() => {
  for (const each of said) each.mockRestore()
})
beforeEach(() => {
  gate = startFakeGate()
  Object.assign(process.env, { REALTIME_GATE_URL: gate.url, REALTIME_GATE_KEY: 'k' })
})
afterEach(async () => {
  delete process.env.REALTIME_GATE_URL
  delete process.env.REALTIME_GATE_KEY
  await gate.stop()
})
const realtime = defineRealtime({})

test('a frame is one call with a key, its own or the one of the caller, and any data', async () => {
  await realtime.stream('7', {})
  await realtime.stream('7', { n: 2 }, { key: '1/2', seq: 2 })
  await realtime.stream('7', { n: 3 }, { seq: 3 })
  const messages = gate.requests.map(({ body }) => body.messages)
  expect(messages).toEqual([
    [{ to: ['stream/7'], frame: { t: 'frame', d: {} }, key: expect.stringMatching(/^[\da-f-]{36}$/u) }],
    [{ to: ['stream/7'], frame: { t: 'frame', d: { n: 2 } }, key: '1/2', seq: 2 }],
    /* Said again it is the same frame by its number; a key made up for one call would say that it is not. */
    [{ to: ['stream/7'], frame: { t: 'frame', d: { n: 3 } }, seq: 3 }],
  ])
})

test.each<[status: number, what: string, is: string]>([
  [422, 'a gate of a former version: a stream is no circle to it', 'off'],
  [403, 'a gate that has no streams for this portal', 'off'],
  [429, 'no room now', 'lost'],
  [401, 'a key that is being changed', 'lost'],
  [503, 'Centrifugo is silent', 'lost'],
])('%d: %s', async (status, _what, is) => {
  gate.state.mood = status
  const portal = defineRealtime({})
  expect(await portal.stream('7', { n: 1 })).toEqual({ is } as never)
  expect(await portal.streamPass('1', '7')).toEqual({ is } as never)
})

test('a frame that was lost is said by nobody again, and nobody is told to read', async () => {
  gate.state.mood = () => false
  expect(await realtime.stream('7', { n: 1 })).toEqual({ is: 'lost' })
  gate.state.mood = 'up'
  await Bun.sleep(700)
  await realtime.idle()
  expect(gate.requests).toHaveLength(1)
})

test('a defect of the call is named in the log and goes nowhere', async () => {
  /* `{"text":""}` is eleven bytes, and the ceiling is of the data without what stands around them. */
  const text = 'x'.repeat(STREAM_BYTES_MAX - 11)
  expect(await realtime.stream('7', { text })).toMatchObject({ is: 'written' })
  gate.requests.length = 0
  for (const each of said) each.mockClear()
  for (let at = 0; at < 5; at += 1) expect(await realtime.stream('8', { text: `${text}x` })).toEqual({ is: 'refused' })
  expect(await realtime.stream('9', { text: `${text}x` })).toEqual({ is: 'refused' })
  expect(said.flatMap(({ mock }) => mock.calls)).toHaveLength(2)
  expect(await realtime.stream('two words', {})).toEqual({ is: 'refused' })
  expect(await realtime.stream('7', {}, { seq: 0 })).toEqual({ is: 'refused' })
  expect(await realtime.stream('7', {}, { key: '' })).toEqual({ is: 'refused' })
  for (const patience of [150, 0, Number.NaN])
    expect(await realtime.stream('7', {}, { patience })).toEqual({ is: 'refused' })
  expect(await realtime.streamPass('', '7')).toEqual({ is: 'refused' })
  expect(gate.requests).toEqual([])
})

test('the caller is in a hurry: the gate gives up before he does', async () => {
  gate.state.mood = 'silent'
  const hurried = defineRealtime({})
  const startedAt = performance.now()
  expect(await hurried.stream('7', {}, { patience: 1000 })).toEqual({ is: 'lost' })
  expect(performance.now() - startedAt).toBeWithin(900, 1200)
  const { patience } = gate.requests[0]!.body
  expect(patience).toBeWithin(2 * ATTEMPT_MS, 1000)
  expect(gateFor(CALL_MS)).toBe(GATE_MS)
})

test('one silence is one, however many answers were written beside each other', async () => {
  gate.state.mood = 'silent'
  const pod = defineRealtime({})
  const say = (id: string) => pod.stream(id, {}, { patience: 400 })
  const ids = ['a', 'b', 'c', 'd']
  expect(await Promise.all(ids.map(async (id, at) => (await Bun.sleep(at * 50), say(id))))).toEqual(
    ids.map(() => ({ is: 'lost' })),
  )
  gate.state.mood = 'up'
  expect((await Promise.all(ids.map((id) => say(id)))).map(({ is }) => is)).toEqual(ids.map(() => 'written'))
})

test('a gate that is down for a while does not cost its patience for each frame, and is found when it is back', async () => {
  gate.state.mood = 'silent'
  const waiting = defineRealtime({})
  let spent = 0
  const say = async () => {
    const startedAt = performance.now()
    const { is } = await waiting.stream('7', {}, { patience: 200 })
    spent += performance.now() - startedAt
    return is
  }
  for (let at = 0; at < 50; at += 1) expect(await say()).toBe('lost')
  expect(spent).toBeLessThan(600)
  gate.state.mood = 'up'
  await Bun.sleep(1100)
  expect(await say()).toBe('written')
  expect(await say()).toBe('written')
})

test('without a gate there are no streams', async () => {
  delete process.env.REALTIME_GATE_URL
  expect(await realtime.stream('7', {})).toEqual({ is: 'off' })
  expect(await realtime.streamPass('1', '7')).toEqual({ is: 'off' })
})
