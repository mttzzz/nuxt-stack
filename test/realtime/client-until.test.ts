import { afterEach, beforeEach, expect, jest, spyOn, test } from 'bun:test'

import { type QueryClient, type QueryMeta, QueryObserver } from '@tanstack/vue-query'

import { createQueryClient } from '../../src/query/index.ts'
import { trustConnection } from '../../src/realtime/client/freshness.ts'
import { createRereads, type Rereads } from '../../src/realtime/client/rereads.ts'
import { watchUntil } from '../../src/realtime/client/until.ts'
import { startPage } from './client-page.ts'

/* An answer that changes by the clock is read again at the moment it has named. The connection is on, and nobody tells of anything. */

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

type Until = QueryMeta['until']

let page: ReturnType<typeof startPage>
let client: QueryClient
let rereads: Rereads
let ahead: number | undefined
/** When each query was read, ms from the start. */
let reads: { name: string; at: number }[]
let start: number
const stops: (() => void)[] = []

beforeEach(() => {
  page = startPage()
  client = createQueryClient({ staleTime: 0, refetchOnReturn: true, retries: 0 })
  client.mount()
  rereads = createRereads(client, page.clock)
  ahead = undefined
  reads = []
  start = page.clock.now()
  stops.push(
    watchUntil(client, rereads, page.clock, () => ahead),
    trustConnection(client, {
      isSure: (query) => !query.state.isInvalidated,
      isComing: () => false,
      isReturning: () => false,
    }),
  )
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  rereads.stop()
  client.clear()
  client.unmount()
  page.stop()
})

function show(name: string, until: Until, isSeenHidden = false): () => void {
  const observer = new QueryObserver(client, {
    queryKey: [name],
    queryFn() {
      reads.push({ name, at: page.clock.now() - start })
      return Promise.resolve({ of: name })
    },
    meta: { live: ['tasks'], until, isSeenHidden },
  })
  const stop = observer.subscribe(() => {})
  stops.push(stop)
  return stop
}
/** What was read since the last question. */
const taken = () => reads.splice(0)
function look(isShown: boolean): void {
  page.show(isShown)
  page.emit(page.window, 'visibilitychange')
}
/** The moment of the clock that comes round, as «today» has it. */
const nextHour = () => start + HOUR * (Math.floor((page.clock.now() - start) / HOUR) + 1)

test('it is read again some seconds after its moment, each time once', async () => {
  show('today', nextHour)
  await page.pass(HOUR)
  expect(taken()).toEqual([{ name: 'today', at: 0 }])
  await page.pass(HOUR)
  const [read, ...more] = taken()
  expect(more).toEqual([])
  expect(read!.at).toBeWithin(HOUR + SECOND, HOUR + 5 * SECOND + 100)
  await page.pass(HOUR)
  expect(taken()).toHaveLength(1)
})

test('a date, a string and no moment at all', async () => {
  show('date', () => new Date(start + MINUTE))
  show('text', () => new Date(start + MINUTE).toISOString())
  show('nothing', () => undefined)
  show('null', () => null)
  await page.settle()
  taken()
  await page.pass(MINUTE + 10 * SECOND)
  expect(
    taken()
      .map(({ name }) => name)
      .toSorted(),
  ).toEqual(['date', 'text'])
})

test('the tabs of a crowd do not ask in one second', async () => {
  for (let tab = 0; tab < 100; tab += 1) show(String(tab), () => start + MINUTE)
  await page.settle()
  taken()
  await page.pass(MINUTE + 10 * SECOND)
  const seconds = Map.groupBy(taken(), ({ at }) => Math.floor(at / SECOND))
  /* Not at the very moment: the clocks may differ by a part of a second. */
  expect(Math.min(...seconds.keys())).toBe(61)
  expect(seconds.size).toBeGreaterThanOrEqual(4)
  expect(Math.max(...[...seconds.values()].map((one) => one.length))).toBeLessThan(50)
})

test('a hidden tab reads when it is shown', async () => {
  show('today', nextHour)
  await page.pass(SECOND)
  taken()
  look(false)
  await page.pass(3 * HOUR)
  expect(taken()).toEqual([])
  look(true)
  await page.pass(100)
  expect(taken()).toHaveLength(1)
})

test('what is seen in a hidden tab is read there at its moment', async () => {
  show('list', nextHour)
  show('number', nextHour, true)
  await page.pass(SECOND)
  taken()
  look(false)
  await page.pass(HOUR + 5 * SECOND)
  expect(taken().map(({ name }) => name)).toEqual(['number'])
})

test('a tab that has slept through it reads on return, one that has slept less does not', async () => {
  show('today', nextHour)
  await page.pass(SECOND)
  taken()
  page.sleep(HOUR / 2)
  look(true)
  await page.pass(100)
  expect(taken()).toEqual([])
  page.sleep(HOUR / 2)
  look(true)
  await page.pass(100)
  expect(taken()).toHaveLength(1)
})

test('and within a minute where the browser has not told of the return', async () => {
  show('today', nextHour)
  await page.pass(SECOND)
  taken()
  page.sleep(2 * HOUR)
  await page.pass(MINUTE + 5 * SECOND)
  expect(taken()).toHaveLength(1)
})

test('a page opened again reads at once after the moment, and nothing before it', async () => {
  const until = () => start + HOUR
  show('today', until)()
  await page.pass(SECOND)
  taken()
  show('today', until)()
  await page.settle()
  expect(taken()).toEqual([])
  page.sleep(HOUR)
  show('today', until)
  await page.pass(100)
  expect(taken()).toHaveLength(1)
})

test('an answer that was over when it came is read once a minute, however often the person comes back', async () => {
  show('overdue', () => start - HOUR)
  await page.pass(SECOND)
  taken()
  for (let turn = 0; turn < 50; turn += 1) {
    look(false)
    look(true)
    await page.pass(SECOND)
  }
  expect(taken()).toEqual([])
  await page.pass(10 * MINUTE)
  expect(taken().length).toBeWithin(9, 12)
})

test('the moment is by the clock of the server, also when that becomes known later', async () => {
  show('today', () => start + HOUR)
  await page.pass(SECOND)
  taken()
  ahead = 10 * MINUTE
  await page.pass(HOUR)
  expect(taken()[0]!.at).toBeWithin(50 * MINUTE + SECOND, 50 * MINUTE + 5 * SECOND + 100)
})

test('a read that had left before the moment is repeated after it', async () => {
  show('today', () => start + MINUTE)
  await page.pass(MINUTE - 20)
  taken()
  void client.refetchQueries({ queryKey: ['today'] })
  await page.pass(10 * SECOND)
  expect(taken().map(({ at }) => at > MINUTE)).toEqual([false, true])
})

test('answers from before the watch: read at their moment, and at once when that has passed in between', async () => {
  for (const stop of stops.splice(0)) stop()
  show('today', nextHour)
  await page.pass(SECOND)
  const watch = () => stops.push(watchUntil(client, rereads, page.clock, () => ahead))
  watch()
  await page.pass(HOUR + 5 * SECOND)
  expect(taken()).toHaveLength(2)

  /* It answers on the last second of the hour, and is watched on the first one of the next. */
  stops.pop()!()
  await page.pass(HOUR - (page.clock.now() - start - HOUR) - 500)
  /* The library notes the time of an answer by the clock of the computer. */
  jest.setSystemTime(page.clock.now())
  void client.refetchQueries({ queryKey: ['today'] })
  await page.pass(SECOND)
  expect(taken()).toHaveLength(1)
  watch()
  await page.pass(6 * SECOND)
  expect(taken()).toHaveLength(1)
})

test('a function that throws takes the moment from its own query alone', async () => {
  const said = spyOn(console, 'error').mockImplementation(() => {})
  show('broken', () => {
    throw new Error('no such field')
  })
  show('today', () => start + MINUTE)
  await page.pass(MINUTE + 10 * SECOND)
  expect(taken().map(({ name }) => name)).toEqual(['broken', 'today', 'today'])
  expect(said).toHaveBeenCalled()
  said.mockRestore()
})
