import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { type QueryClient, QueryObserver } from '@tanstack/vue-query'

import { createQueryClient } from '../../src/query/index.ts'
import { isMadeOf } from '../../src/realtime/client/live.ts'
import { createRereads, type Rereads } from '../../src/realtime/client/rereads.ts'
import { sums } from '../../src/realtime/client/sums.ts'
import type { Live } from '../../src/realtime/types.ts'
import { startPage } from './client-page.ts'

let page: ReturnType<typeof startPage>
let client: QueryClient
let rereads: Rereads
let reads: string[]
/** What was known each time the state of the screen was said to have changed. */
let told: boolean[]
const stops: (() => void)[] = []

beforeEach(() => {
  page = startPage()
  client = createQueryClient({ staleTime: Number.POSITIVE_INFINITY, refetchOnReturn: false, retries: 0 })
  told = []
  rereads = createRereads(client, page.clock, () => told.push(rereads.isBehind()))
  reads = []
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  rereads.stop()
  client.clear()
  page.stop()
})

/** A query on the screen; its answer takes `takes` ms, and the pod asks to `rest` ms after it. */
function show(
  name: string,
  live: Live,
  { takes = 0, rest, every }: { takes?: number; rest?: number; every?: number } = {},
) {
  const observer = new QueryObserver(client, {
    queryKey: [name],
    async queryFn() {
      reads.push(rereads.leaving()?.isCaused ? `${name}!` : name)
      if (rest !== undefined) rereads.leaving()?.setRest(rest)
      if (takes > 0) await new Promise((resolve) => setTimeout(resolve, takes))
      return reads.length
    },
    meta: { live, ...(every !== undefined && { every }) },
  })
  const stop = observer.subscribe(() => {})
  stops.push(stop)
  return stop
}
const mark = (table: string, { ids }: { ids?: string[] } = {}) => rereads.mark((query) => isMadeOf(query, table, ids))
/** The first reads are over, and long ago. */
async function rested(): Promise<void> {
  await page.pass(60_000)
  reads.length = 0
}

describe('what is read', () => {
  test('a query is found by its table and by its row', async () => {
    show('list', ['claims'])
    show('one', [['claims', '17']])
    show('other', [['claims', '18']])
    show('words', 'claims')
    await rested()

    mark('claims', { ids: ['17'] })
    await page.pass(1000)
    expect(reads).toEqual(['list!', 'one!'])

    await rested()
    mark('claims')
    await page.pass(1000)
    expect(reads).toEqual(['list!', 'one!', 'other!'])
  })

  test('what has left the screen is not read, but is old when it comes back', async () => {
    const hide = show('list', ['claims'])
    await rested()
    hide()
    mark('claims')
    await page.pass(5000)
    expect(reads).toEqual([])

    show('list', ['claims'])
    await page.settle()
    expect(reads).toEqual(['list'])
  })

  test('a read in flight when the mark comes is repeated once, one that has left after it is not', async () => {
    show('list', ['claims'], { takes: 1000 })
    await page.pass(100)
    mark('claims')
    await page.pass(500)
    mark('claims')
    await page.pass(10_000)
    expect(reads).toEqual(['list', 'list!'])

    await rested()
    mark('claims')
    void client.refetchQueries({ queryKey: ['list'] })
    await page.pass(10_000)
    expect(reads).toEqual(['list'])
  })

  test('under a stream of changes a slow read still comes to its end', async () => {
    show('list', ['claims'], { takes: 3000 })
    await rested()
    const before = client.getQueryState(['list'])!.dataUpdateCount
    for (let turn = 0; turn < 200; turn += 1) {
      mark('claims')
      await page.pass(100)
    }
    expect(client.getQueryState(['list'])!.dataUpdateCount - before).toBeGreaterThanOrEqual(3)
  })

  test('the mark is on the query at once, before the read', async () => {
    show('list', ['claims'])
    await rested()
    mark('claims')
    expect(client.getQueryState(['list'])?.isInvalidated).toBe(true)
  })
})

describe('when it is read', () => {
  test('at once after a quiet time, and messages that come together are one read', async () => {
    show('list', ['claims'], { rest: 1000 })
    await rested()
    for (let turn = 0; turn < 3; turn += 1) {
      mark('claims')
      await page.pass(10)
    }
    await page.pass(20)
    expect(reads).toEqual(['list!'])
  })

  test('under a stream of changes each query rests as long as the pod has told', async () => {
    show('list', ['claims'], { rest: 1000, takes: 200 })
    show('report', ['claims'], { rest: 10_000 })
    await rested()
    for (let turn = 0; turn < 300; turn += 1) {
      mark('claims')
      await page.pass(100)
    }
    /* 30 s of 1.2 s and of 10 s each. */
    expect(reads.filter((name) => name === 'list!').length).toBeWithin(24, 27)
    expect(reads.filter((name) => name === 'report!').length).toBeWithin(3, 5)
  })

  test('`every` is a wish of the project on top', async () => {
    show('list', ['claims'], { every: 30 })
    await page.pass(1000)
    reads.length = 0
    mark('claims')
    await page.pass(28_000)
    expect(reads).toEqual([])
    await page.pass(2000)
    expect(reads).toEqual(['list!'])
  })

  test('the tab whose person has just acted does not wait', async () => {
    show('list', ['claims'], { rest: 20_000 })
    await page.pass(1000)
    reads.length = 0
    void client
      .getMutationCache()
      .build(client, { mutationFn: async () => 1 })
      .execute(undefined)
    await page.settle()
    mark('claims')
    await page.pass(50)
    expect(reads).toEqual(['list!'])
    /* Read since: what comes next is as from anybody. */
    mark('claims')
    await page.pass(2000)
    expect(reads).toEqual(['list!'])
  })

  test('while an optimistic change is on the screen nothing is read over it, and nothing is lost', async () => {
    show('list', ['claims'])
    await rested()
    const write = (takes: number) =>
      void client
        .getMutationCache()
        .build(client, { mutationFn: () => new Promise((resolve) => setTimeout(resolve, takes)), onMutate: () => 1 })
        .execute(undefined)
    write(2000)
    write(4000)
    await page.settle()
    mark('claims')
    await page.pass(3900)
    expect(reads).toEqual([])
    await page.pass(200)
    expect(reads).toEqual(['list!'])
  })
})

describe('is the screen behind?', () => {
  test('from the moment a read has left until it is answered, not while a change waits for its turn', async () => {
    show('list', ['claims'], { takes: 8000, rest: 11_000 })
    await page.pass(9000)
    reads.length = 0
    mark('claims')
    await page.pass(9000)
    expect(rereads.isBehind()).toBe(false)
    await page.pass(2000)
    expect(reads).toEqual(['list!'])
    expect(rereads.isBehind()).toBe(true)
    await page.pass(8000)
    expect(rereads.isBehind()).toBe(false)
  })

  test('whoever reads it: a return to the tab too', async () => {
    show('list', ['claims'], { takes: 8000 })
    await rested()
    mark('claims')
    void client.refetchQueries({ queryKey: ['list'] })
    await page.pass(1000)
    expect(reads).toEqual(['list'])
    expect(rereads.isBehind()).toBe(true)
    await page.pass(8000)
    expect(rereads.isBehind()).toBe(false)
  })

  test('the answer to a read that had left before the change does not count', async () => {
    show('list', ['claims'], { takes: 2000, rest: 100 })
    await rested()
    void client.refetchQueries({ queryKey: ['list'] })
    await page.pass(500)
    mark('claims')
    await page.pass(1000)
    expect(told).toEqual([true])
    await page.pass(700)
    expect(reads).toEqual(['list', 'list!'])
    expect(rereads.isBehind()).toBe(true)
    await page.pass(2000)
    expect(rereads.isBehind()).toBe(false)
  })

  test('under a stream of changes every answer counts', async () => {
    show('list', ['claims'], { takes: 1000 })
    await rested()
    let answered = 0
    for (let turn = 0; turn < 100; turn += 1) {
      mark('claims')
      await page.pass(100)
      if (!rereads.isBehind()) answered += 1
    }
    expect(answered).toBeGreaterThan(20)
  })

  test('a refusal is an answer, no answer is not', async () => {
    let status = 403
    const observer = new QueryObserver(client, {
      queryKey: ['one'],
      queryFn: () => Promise.reject(Object.assign(new Error('no'), { status })),
      meta: { live: ['claims'] },
    })
    stops.push(observer.subscribe(() => {}))
    await rested()
    mark('claims')
    await page.pass(1000)
    expect(rereads.isBehind()).toBe(false)
    status = 503
    mark('claims')
    await page.pass(1000)
    expect(rereads.isBehind()).toBe(true)
  })
})

describe('a tab nobody looks at', () => {
  test('a person who has come back does not rest: neither what waits already nor the first change after it', async () => {
    show('list', ['claims'], { rest: 50_000 })
    await page.pass(1000)
    reads.length = 0
    mark('claims')
    await page.pass(1000)
    expect(reads).toEqual([])
    rereads.back()
    await page.pass(10)
    expect(reads).toEqual(['list!'])

    await page.pass(6000)
    rereads.back()
    mark('claims')
    await page.pass(10)
    expect(reads).toEqual(['list!', 'list!'])
    mark('claims')
    await page.pass(4000)
    expect(reads).toEqual(['list!', 'list!'])
  })

  test('what it has missed is not put off to be merged when a person has come back', async () => {
    show('list', ['claims'])
    await rested()
    rereads.back()
    mark('claims')
    mark('claims')
    await page.pass(10)
    expect(reads).toEqual(['list!'])
  })

  test('reads nothing, however long, and what is overdue at once when it is shown', async () => {
    show('list', ['claims'])
    show('other', ['orders'])
    await rested()
    page.show(false)
    for (let turn = 0; turn < 5; turn += 1) {
      mark('claims')
      await page.pass(60_000)
    }
    expect(reads).toEqual([])
    page.show(true)
    await page.pass(10)
    expect(reads).toEqual(['list!'])
  })

  test('a sleep counts as time that has passed; a clock put back does not stop the reads', async () => {
    show('list', ['claims'])
    await rested()
    mark('claims')
    page.sleep(3_600_000)
    page.show(true)
    await page.pass(10)
    expect(reads).toEqual(['list!'])

    await rested()
    mark('claims')
    page.sleep(-3_600_000)
    page.show(true)
    await page.pass(10)
    expect(reads).toEqual(['list!'])
    page.sleep(-3_600_000)
    mark('claims')
    await page.pass(400)
    expect(reads).toEqual(['list!', 'list!'])
  })

  test('what the connection brings goes first', async () => {
    show('list', ['claims'])
    await rested()
    rereads.hold(true)
    mark('claims')
    await page.pass(1000)
    expect(reads).toEqual([])
    rereads.hold(false)
    await page.pass(10)
    expect(reads).toEqual(['list!'])
  })
})

describe('what is told of the reads', () => {
  const said = () => Object.fromEntries(sums.take())
  const change = (table: string, age?: number) => rereads.mark((query) => isMadeOf(query, table), { age })

  test('what came of a message', async () => {
    show('list', ['claims'])
    const leave = show('left', ['orders'])
    await rested()
    leave()
    expect([change('claims'), change('claims'), change('orders'), change('unheard-of')]).toEqual([
      'read',
      'merged',
      'idle',
      'idle',
    ])
  })

  test('from the commit to the screen, by the first of the changes one read has brought', async () => {
    show('list', ['claims'], { takes: 500 })
    await rested()
    sums.take()
    change('claims', 1000)
    await page.pass(10)
    change('claims', 40)
    await page.pass(2000)
    /* Merged for 30 ms after the first, read for 500, drawn in a frame. */
    const { 'fresh screen': fresh, tab_old_seconds: old } = said()
    expect(fresh![0]).toBeWithin(1.52, 1.58)
    expect(fresh!.slice(1)).toEqual([0, 0, 0, 0, 0, 1])
    expect(old![0]).toBeWithin(0.52, 0.56)
  })

  test('a change during the read is not on the screen with it', async () => {
    show('list', ['claims'], { takes: 1000 })
    await rested()
    sums.take()
    change('claims', 0)
    await page.pass(800)
    change('claims', 0)
    await page.pass(6000)
    const { 'fresh screen': fresh, tab_old_seconds: old } = said()
    /* The first is there after a second, the second with the read after that. */
    expect(fresh!.slice(1).reduce((sum, each) => sum + each, 0)).toBe(2)
    expect(old![0]).toBeWithin(2.2, 3.5)
  })

  test('nobody looks, the person has done it, the age is not known: nothing is said of the time', async () => {
    show('list', ['claims'])
    await rested()
    sums.take()
    change('claims')
    await page.pass(1000)
    change('claims', 100)
    page.show(false)
    await page.pass(5000)
    page.show(true)
    await page.pass(5000)
    void client
      .getMutationCache()
      .build(client, { mutationFn: async () => 1 })
      .execute(undefined)
    await page.settle()
    change('claims', 100)
    await page.pass(5000)
    expect(said()['fresh screen']).toBeUndefined()
  })
})
