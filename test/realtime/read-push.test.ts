import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'

import type { ChangesMessage } from '../../src/realtime/changes/merge.ts'
import { stateOf } from '../../src/realtime/difference.ts'
import { notePrice, noteReader } from '../../src/realtime/pace.ts'
import type { Circle, Push } from '../../src/realtime/protocol.ts'
import {
  channelFor,
  hear,
  hasPushed,
  noteRun,
  passFor,
  type PushedQuery,
  startPushes,
  stopPushes,
} from '../../src/realtime/read/push.ts'

/* When a pod runs a query for the tabs that watch it, what it sends, and when it stops. */

let sent: { to: readonly Circle[]; push: Push }[]
let watchers: number | undefined
let passes: string[]
/** Circles of each question who listens. */
let asked: number[]
let runs: number
let failure: Error | undefined
let list: object
let queries = 0

const rowsOf = (n: number, size = 20) => Array.from({ length: size }, (_, id) => ({ id, n: id === 0 ? n : 0 }))

beforeEach(() => {
  jest.useFakeTimers()
  sent = []
  passes = []
  asked = []
  watchers = 40
  runs = 0
  failure = undefined
  list = { rows: rowsOf(1) }
  startPushes({
    isWatched: (table) => table !== 'unwatched',
    async deliver(messages) {
      for (const { to, frame } of messages) sent.push({ to, push: (frame as { d: Push }).d })
    },
    async call(name, body) {
      if (name === 'itemToken') {
        passes.push((body as { circle: string }).circle)
        return { is: 'done', answer: { token: 'pass', channel: '' } } as never
      }
      if (watchers === undefined) return { is: 'silent', why: 'test' } as never
      const { length } = (body as { circles: string[] }).circles
      asked.push(length)
      /* What the gate takes in one call. */
      if (length > 1000) return { is: 'refused', why: 'test' } as never
      return { is: 'done', answer: { counts: (body as { circles: string[] }).circles.map(() => watchers) } } as never
    },
  })
})
afterEach(async () => {
  await stopPushes()
  jest.useRealTimers()
})

const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 10) {
    jest.advanceTimersByTime(10)
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
  }
}
function queryOf(readers: number, price = 20): PushedQuery {
  queries += 1
  const key = `group/7 /api/pushed-${String(queries)}?`
  notePrice(key, price)
  for (let id = 0; id < readers; id += 1) noteReader(key, String(id))
  return {
    key,
    scope: 'group/7',
    tables: ['claims'],
    run: () => read(key),
  }
}
/** A run for the marks, whoever asks for it. */
async function read(key: string): Promise<void> {
  const note = noteRun(key)
  runs += 1
  if (failure) {
    note()
    throw failure
  }
  note({ state: stateOf(list), at: `7:${String(runs)}:${String(runs)}:` })
}
const watch = (query: PushedQuery) => channelFor(query, stateOf(list)!)
const change = (t = 'claims', to: Circle = 'group/7'): ChangesMessage[] => [{ to: [to], frame: { t } }]

test('few readers, a dear query, a table that tells of nothing: they read as ever', () => {
  expect(watch(queryOf(9))).toBeUndefined()
  expect(watch(queryOf(50, 300))).toBeUndefined()
  expect(watch({ ...queryOf(50), tables: ['claims', 'unwatched'] })).toBeUndefined()
  expect(watch(queryOf(10))).toStartWith('~query/group/7/')
})

test('a run for a change of its table in its circle, and for no other', async () => {
  const item = watch(queryOf(40))!
  hear(change('posts'))
  hear(change('claims', 'group/8'))
  await pass(1000)
  expect(runs).toBe(0)

  list = { rows: rowsOf(2) }
  hear(change())
  await pass(20)
  expect(sent).toEqual([
    { to: [`item/${item}` as Circle], push: { at: '7:1:1:', to: stateOf(list)!.name, difference: expect.any(Object) } },
  ])
  hear(change('claims', 'all'))
  hear(undefined)
  await pass(500)
  /* Nothing has changed: said without a difference. */
  expect(sent[1]!.push).toEqual({ at: '7:2:2:', to: stateOf(list)!.name })
})

test('a run that somebody else has asked for is pushed too, unless it has nothing new to say', async () => {
  const query = queryOf(40)
  watch(query)
  await read(query.key)
  expect(sent).toEqual([])
  expect(hasPushed(query.key)).toBe(false)
  list = { rows: rowsOf(2) }
  await read(query.key)
  expect(sent.map(({ push }) => push.difference !== undefined)).toEqual([true])
  expect(hasPushed(query.key)).toBe(true)
})

test('a change that comes while the query runs has a run of its own; many that wait for one have one', async () => {
  const query = queryOf(40)
  const starts: (() => void)[] = []
  watch({
    ...query,
    run: () =>
      new Promise<void>((resolve) => {
        starts.push(() => resolve(read(query.key)))
      }),
  })
  hear(change())
  hear(change())
  expect(starts).toHaveLength(1)
  starts[0]!()
  hear(change())
  hear(change())
  expect(starts).toHaveLength(2)
})

test('what does not fit into a message is said without rows, a run that has failed without anything', async () => {
  const long = (word: string, changed: number) =>
    Array.from({ length: 1000 }, (_, id) => ({ id, title: `${id < changed ? word : 'old'} ${'x'.repeat(60)}` }))
  list = { rows: long('old', 0) }
  watch(queryOf(40))
  hear(change())
  await pass(200)
  sent = []
  runs = 0
  /* A tenth of a long list: worth a difference, and more than 4 KB. */
  list = { rows: long('new', 100) }
  hear(change())
  await pass(20)
  expect(sent[0]!.push).toEqual({ at: '7:1:1:', to: stateOf(list)!.name })
  failure = new Error('no database')
  hear(change())
  await pass(200)
  expect(sent[1]!.push).toEqual({})
})

describe('nobody looks any more', () => {
  test('seen by the count of the gate twice in a row; a gate that is silent says nothing', async () => {
    const query = queryOf(40)
    watch(query)
    watchers = 0
    await pass(9_000)
    watchers = undefined
    await pass(20_000)
    expect(sent).toEqual([])
    watchers = 4
    await pass(5_000)
    expect(sent).toEqual([])
    await pass(5_000)
    expect(sent.map(({ push }) => push)).toEqual([{ isOver: true }])
    expect(hasPushed(query.key)).toBe(false)
    hear(change())
    await pass(1000)
    expect(runs).toBe(0)
  })

  test('more queries than one question may name are counted all the same', async () => {
    const all = Array.from({ length: 1_200 }, () => queryOf(10))
    for (const query of all) watch(query)
    watchers = 0
    await pass(15_100)
    /* Three times, and nobody twice in a row. */
    expect(asked).toEqual([1000, 200, 1000, 200, 1000, 200])
    expect(sent).toHaveLength(1_200)
  })

  test('a pod that is told to stop says so to every channel', async () => {
    const query = queryOf(40)
    watch(query)
    watch(queryOf(40))
    await stopPushes()
    expect(sent.map(({ push }) => push)).toEqual([{ isOver: true }, { isOver: true }])
  })
})

test('a pass is for the channel of this very query, of any pod; of this one only while it pushes', async () => {
  const query = queryOf(40)
  const item = watch(query)!
  const seconds = { seconds: 60, joinSeconds: 5 }
  expect(await passFor('1', item, query, seconds)).toBe('pass')
  const other = item.replace(/\/[\da-f]{8}-/u, '/00000000-')
  expect(await passFor('1', other, query, seconds)).toBe('pass')
  for (const [wrong, of] of [
    [item, queryOf(40)],
    [item, { ...query, scope: 'group/8' as const }],
    ['claims/17', query],
    [`${item}0`, query],
  ] as const)
    expect(await passFor('1', wrong, of, seconds)).toBeUndefined()
  expect(passes).toEqual([`item/${item}`, `item/${other}`])
  await pass(20_000)
  watchers = 0
  await pass(15_000)
  expect(await passFor('1', item, query, seconds)).toBeUndefined()
})
