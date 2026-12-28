import { expect, test } from 'bun:test'

import { gapOf, gapOfPushes, isDear, keyOf, notePrice, noteReader, readersOf, restOf } from '../../src/realtime/pace.ts'
import { createLine } from '../../src/realtime/read/line.ts'
import { createSlots, slotsOf } from '../../src/realtime/slots.ts'

/* The line alone: a run is a promise in the hands of the test. */

function stage<Item>(options: Omit<Parameters<typeof createLine<Item, number>>[0], 'run'> = {}) {
  const runs: { items: readonly Item[]; answer: PromiseWithResolvers<number>; at: number }[] = []
  const wait = createLine<Item, number>({
    ...options,
    run(items) {
      const answer = Promise.withResolvers<number>()
      runs.push({ items: [...items], answer, at: performance.now() })
      return answer.promise
    },
  })
  return { runs, wait }
}
const settled = () => Bun.sleep(1)

test('who comes while a query runs never gets its answer, but that of the one run after it, with all the others', async () => {
  const { runs, wait } = stage<string>()
  const first = wait('list', 'anna')
  await settled()
  const [second, third] = [wait('list', 'boris'), wait('list', 'vera')]
  await settled()
  expect(runs.map(({ items }) => items)).toEqual([['anna']])

  runs[0]!.answer.resolve(1)
  expect(await first).toBe(1)
  await settled()
  expect(runs.map(({ items }) => items)).toEqual([['anna'], ['boris', 'vera']])
  runs[1]!.answer.resolve(2)
  expect(await Promise.all([second, third])).toEqual([2, 2])
})

test('another key does not wait', async () => {
  const { runs, wait } = stage<string>()
  void wait('list', 'anna')
  void wait('report', 'anna')
  await settled()
  expect(runs).toHaveLength(2)
})

test('a run that fails fails for those who waited for it, and the next one runs', async () => {
  const { runs, wait } = stage<string>()
  const failed = Promise.allSettled([wait('list', 'anna'), wait('list', 'boris')])
  await settled()
  const next = wait('list', 'vera')
  runs[0]!.answer.reject(new Error('no'))
  expect((await failed).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
  await settled()
  runs[1]!.answer.resolve(2)
  expect(await next).toBe(2)
})

test('a run that hangs is given up with a 503, and lets its place and the next run go', async () => {
  const slots = createSlots(1)
  const { runs, wait } = stage<string>({ runMs: 40, slotsOf: () => slots })
  const hanging = wait('list', 'anna')
  await settled()
  const next = wait('list', 'boris')
  await expect(hanging).rejects.toMatchObject({ status: 503 })
  await settled()
  runs[1]!.answer.resolve(2)
  expect(await next).toBe(2)
  expect(await slots.take()).toBe(true)
})

test('runs of one key start no closer than the gap; the first of a crowd waits for the others', async () => {
  const { runs, wait } = stage<number>({ gapOf: () => 80, gatherOf: () => 20 })
  void wait('list', 1)
  await Bun.sleep(5)
  void wait('list', 2)
  await Bun.sleep(30)
  expect(runs.map(({ items }) => items)).toEqual([[1, 2]])
  runs[0]!.answer.resolve(1)
  void wait('list', 3)
  await Bun.sleep(100)
  expect(runs).toHaveLength(2)
  expect(runs[1]!.at - runs[0]!.at).toBeGreaterThanOrEqual(78)
})

test('while the places are taken, whoever comes joins the run that waits', async () => {
  const slots = createSlots(1)
  const { runs, wait } = stage<string>({ slotsOf: () => slots })
  void wait('report', 'anna')
  await settled()
  void wait('list', 'boris')
  await settled()
  void wait('list', 'vera')
  runs[0]!.answer.resolve(1)
  await settled()
  expect(runs.map(({ items }) => items)).toEqual([['anna'], ['boris', 'vera']])
})

test('more than a run may hold go with the next ones, in the order they came', async () => {
  const { runs, wait } = stage<number>({ max: 2 })
  void wait('each', 0)
  await settled()
  const all = [1, 2, 3, 4, 5].map((item) => wait('each', item))
  for (let turn = 0; turn < 4; turn += 1) {
    runs[turn]!.answer.resolve(turn)
    await settled()
  }
  expect(await Promise.all(all)).toEqual([1, 1, 2, 2, 3])
  expect(runs.map(({ items }) => items)).toEqual([[0], [1, 2], [3, 4], [5]])
})

test('who has gone leaves the line of the places', async () => {
  const slots = createSlots(1)
  expect(await slots.take()).toBe(true)
  const gone = new AbortController()
  const left = slots.take(gone.signal)
  const next = slots.take()
  gone.abort()
  expect(await left).toBe(false)
  slots.release()
  expect(await next).toBe(true)
  expect(await slots.take(AbortSignal.abort())).toBe(false)
})

test('the rest is by the readers of this very query and by its price', () => {
  const [counter, list, report] = ['/counter?', '/list?', '/report?']
  notePrice(counter, 5)
  notePrice(list, 23)
  notePrice(list, 900)
  notePrice(report, 1000)
  for (let person = 0; person < 1500; person += 1) {
    noteReader(counter, String(person))
    noteReader(counter, String(person))
    if (person < 40) noteReader(list, String(person))
    if (person < 29) noteReader(report, String(person))
  }
  expect([counter, list, report].map(readersOf)).toEqual([1500, 40, 29])
  /* Shared: what the answers cost, a tenth of a second, four prices. */
  expect([counter, list, report].map((key) => Math.round(restOf(key, true)))).toEqual([1005, 100, 4000])
  /* Each by itself: the readers together keep three connections busy. */
  expect([counter, list, report].map((key) => Math.round(restOf(key, false)))).toEqual([2500, 307, 9667])
  expect([counter, list, report].map(isDear)).toEqual([false, false, true])
  expect(gapOf('/unknown?')).toBe(100)
})

test('what is remembered is bounded, and the order of the parameters is not another query', () => {
  notePrice('/kept?', 50)
  for (let page = 0; page < 12_000; page += 1) notePrice(`/list?page=${String(page)}`, 1)
  expect(restOf('/kept?', true)).toBe(100)
  expect(gapOf('/kept?')).toBe(100)
  expect(keyOf(new URL('http://a.example/list?b=2&a=1'))).toBe(keyOf(new URL('http://a.example/list?a=1&b=2')))
  expect(keyOf(new URL('http://a.example/list?a=1'))).not.toBe(keyOf(new URL('http://a.example/list?a=2')))
})

test('a push is one message for all: it waits less than a thousand answers would', () => {
  notePrice('/board?', 20)
  for (let id = 0; id < 1500; id += 1) noteReader('/board?', String(id))
  expect([gapOf('/board?'), gapOfPushes('/board?')]).toEqual([100, 300])
  expect(restOf('/board?', true)).toBeCloseTo(1005)
})

test('of the dear reads one at a time: it leaves places for the lists, and one that has gone leaves the line', async () => {
  const [lists, reports] = [slotsOf(false), slotsOf(true)]
  await reports.take()
  let isTaken = false
  const second = reports.take().then(() => (isTaken = true))
  const gone = new AbortController()
  const third = reports.take(gone.signal)
  await lists.take()
  await lists.take()
  gone.abort()
  expect(await third).toBe(false)
  lists.release()
  await settled()
  expect(isTaken).toBe(false)
  reports.release()
  await second

  /* One that goes while it waits for a place gives its turn back. */
  await lists.take()
  reports.release()
  await lists.take()
  const late = new AbortController()
  const fourth = reports.take(late.signal)
  await settled()
  late.abort()
  expect(await fourth).toBe(false)
  lists.release()
  expect(await reports.take(AbortSignal.timeout(1000))).toBe(true)
  reports.release()
  lists.release()
  lists.release()
})
