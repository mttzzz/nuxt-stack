import { afterEach, beforeEach, expect, jest, test } from 'bun:test'

import { createResync } from '../../src/realtime/gate/engine.ts'

/* When everybody is told to read again after the engine was away. The real one is in `gate-outage.test.ts`. */

const START = Date.parse('2026-12-28T00:00:00Z')

type Command = Record<
  string,
  { channel?: string; data: { t?: string; at?: number; within?: number }; idempotency_key?: string }
>

let said: { at: number; within: number | undefined }[]
let counted: number
let mark: { offset: number; data: { at?: number } } | undefined
let isSilent: boolean
const keys = new Set<string>()

/** One engine for all gates: a key is written once, the last word is kept. */
async function batch(commands: readonly object[]) {
  if (isSilent) throw new Error('silent')
  return (commands as Command[]).map((command) => {
    const { history, broadcast, publish } = command
    if (history) return { history: { epoch: 'e', offset: mark?.offset ?? 0, publications: mark ? [mark] : [] } }
    const key = `${broadcast ? 'all' : 'mark'} ${(broadcast ?? publish)!.idempotency_key!}`
    if (keys.has(key)) return {}
    keys.add(key)
    if (broadcast) said.push({ at: Date.now() - START, within: broadcast.data.within })
    if (publish) mark = { offset: (mark?.offset ?? 0) + 1, data: publish.data }
    return {}
  }) as never
}
const gate = () => createResync({ batch }, ['all:my-app'], () => (counted += 1))

beforeEach(() => {
  /* The clock on the wall goes with the timers. */
  jest.useFakeTimers({ now: START })
  said = []
  counted = 0
  mark = undefined
  isSilent = false
  keys.clear()
})
afterEach(() => {
  jest.useRealTimers()
})
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100) {
    jest.advanceTimersByTime(100)
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
  }
}

test('an engine that has carried out every call: nothing is said', async () => {
  const one = gate()
  one.carried()
  await pass(20_000)
  expect(said).toEqual([])
})

test('two gates that have seen it say it once, at the same moment or one after the other', async () => {
  const [one, two] = [gate(), gate()]
  for (const each of [one, two]) each.failed()
  for (const each of [one, two]) each.carried()
  await pass(3_000)
  expect(said).toEqual([{ at: 2_000, within: 2_000 }])

  await pass(20_000)
  for (const each of [one, two]) each.failed()
  one.carried()
  await pass(1_500)
  two.carried()
  await pass(20_000)
  expect(said).toHaveLength(2)
})

test('one that comes and goes: once in ten seconds, and always after the last time', async () => {
  const [one, two] = [gate(), gate()]
  for (let at = 0; at < 6; at += 1) {
    for (const each of [one, two]) each.failed()
    await pass(500)
    for (const each of [one, two]) each.carried()
    await pass(3_500)
  }
  await pass(20_000)
  const times = said.map(({ at }) => at)
  for (const [at, time] of times.slice(1).entries()) expect(time - times[at]!).toBeGreaterThanOrEqual(10_000)
  /* It was back for the last time at 20.5 s. */
  expect(times.at(-1)).toBeGreaterThanOrEqual(22_500)
  expect(said.at(-1)!.within).toBe(times.at(-1)! - 20_500)
  expect(times.length).toBeWithin(2, 4)
})

test('away again before it was said, or silent just then: it is said when it is back', async () => {
  const one = gate()
  one.failed()
  one.carried()
  await pass(1_000)
  one.failed()
  await pass(5_000)
  expect(said).toEqual([])
  one.carried()
  isSilent = true
  await pass(5_000)
  isSilent = false
  one.carried()
  await pass(5_000)
  expect(said).toEqual([{ at: 13_000, within: 2_000 }])
  expect(counted).toBe(1)
})
