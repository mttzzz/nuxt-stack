import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import type { QueryClient } from '@tanstack/vue-query'
import { effectScope, type EffectScope, shallowRef } from 'vue'

import { directReads } from '../../src/errors/direct-reads.ts'
import { createQueryClient } from '../../src/query/index.ts'
import { noteReads } from '../../src/realtime/client/early.ts'
import { trustConnection } from '../../src/realtime/client/freshness.ts'
import { isLiveQuery } from '../../src/realtime/client/is-live.ts'
import { followLists } from '../../src/realtime/client/lists.ts'
import { isMadeOf } from '../../src/realtime/client/live.ts'
import { createRereads, type Rereads } from '../../src/realtime/client/rereads.ts'
import { firstRead, underWay } from '../../src/realtime/client/rest.ts'
import { liveLists } from '../../src/tables/live-lists.ts'
import { type InfiniteRowsOptions, type ListPage, useInfiniteRows } from '../../src/tables/rows.ts'
import { startPage } from './client-page.ts'

interface Row {
  id: number
  title: string
}
type Options = InfiniteRowsOptions<Row, unknown>

let page: ReturnType<typeof startPage>
let client: QueryClient
let rereads: Rereads
/** What the server has: newest first. */
let rows: Row[]
/** Requests as they leave: `!` a change has caused it, `?` nobody has told the tab whose it is. */
let asked: string[]
let takes: number
let fails: Error | undefined
let failures: unknown[]
let stopLists: () => void
const scopes: EffectScope[] = []

beforeEach(() => {
  page = startPage()
  failures = []
  client = createQueryClient({
    staleTime: 0,
    refetchOnReturn: 1000,
    retries: 0,
    onReadFailure: (failure) => failures.push(failure),
    onUnauthorized: (error) => failures.push(error),
  })
  rereads = createRereads(client, page.clock)
  trustConnection(client, { isSure: () => false, isComing: () => false, isReturning: () => false })
  stopLists = followLists(client, { goesOn: rereads.goesOn, takeOver: rereads.takeOver })
  rows = Array.from({ length: 500 }, (_, at) => ({ id: 500 - at, title: `row ${String(500 - at)}` }))
  asked = []
  takes = 0
  fails = undefined
})
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  stopLists()
  rereads.stop()
  client.clear()
  page.stop()
})

const request: NonNullable<Options['request']> = async (_url, { query }) => {
  const { cursor = 0, limit = 50, only } = query as { cursor?: string; limit?: number; only?: string }
  const own = rereads.leaving()
  asked.push(`${only ?? 'all'} ${String(cursor)}+${String(limit)}${own ? (own.isCaused ? '!' : '') : '?'}`)
  const from = Number(cursor)
  const error = fails
  const answer: ListPage<Row> = {
    data: rows.slice(from, from + limit),
    nextCursor: from + limit < rows.length ? String(from + limit) : null,
  }
  if (takes > 0) await new Promise((resolve) => setTimeout(resolve, takes))
  if (error) throw error
  return answer
}

function open(options: Partial<Options> = {}) {
  const query = shallowRef<Record<string, unknown>>({})
  const scope = effectScope()
  scopes.push(scope)
  const list = scope.run(() =>
    useInfiniteRows<Row>({ url: '/api/claims', live: ['claims'], request, query: () => query.value, ...options }),
  )!
  return { list, query, scope }
}
const reading = () => underWay(client.getQueryCache()).length > 0
const mark = (table = 'claims') => rereads.mark((query) => isMadeOf(query, table))
const lose = () => rereads.mark(isLiveQuery, { isLoss: true, isAtOnce: true })
const change = (id: number, title = 'changed') => {
  rows = rows.map((row) => (row.id === id ? { id, title } : row))
}
/** An open list, long after its first read. */
async function rested(options?: Partial<Options>) {
  const own = open(options)
  void own.list.refresh()
  await page.pass(60_000)
  asked.length = 0
  return own
}
const down = () => Object.assign(new Error('503'), { statusCode: 503, status: 503 })

describe('the opening', () => {
  test('costs one request, and a change after it one more', async () => {
    const { list } = open()
    expect(client.getQueryCache().getAll(), 'a list nobody has asked for is no read').toEqual([])
    void list.refresh()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50'])

    change(500)
    mark('partners')
    mark()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50', 'all 0+50!'])
    expect(list.rows.value[0]).toEqual({ id: 500, title: 'changed' })
  })

  test('the page is not at rest before the first answer, and a list that has failed is no answer', async () => {
    let isAnswered = false
    fails = down()
    takes = 1000
    const { list } = open()
    void list.refresh()
    void firstRead(client.getQueryCache()).then(() => (isAnswered = true))
    expect(reading()).toBe(true)
    await page.pass(3000)
    expect([isAnswered, reading()]).toEqual([false, false])
    /* The strip asks for it, not the tab. */
    await page.pass(120_000)
    expect(asked).toHaveLength(1)

    fails = undefined
    void list.retry()
    await page.pass(3000)
    expect(isAnswered).toBe(true)
  })

  test('a change while the first page is on its way is read after it, once', async () => {
    takes = 1000
    const { list } = open()
    void list.refresh()
    await page.pass(500)
    change(500)
    mark()
    mark()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50', 'all 0+50!'])
    expect(list.rows.value[0]?.title).toBe('changed')
  })
})

describe('followed only after its first request has left', () => {
  let stopNoting: () => void
  beforeEach(() => {
    stopLists()
    stopNoting = noteReads(client)
  })
  const followAll = () => {
    stopNoting()
    stopLists = followLists(client, { goesOn: rereads.goesOn, takeOver: rereads.takeOver })
  }
  const standsFor = () => client.getQueryCache().getAll()[0]!

  test('one that has been read is not read again, and hears from then on', async () => {
    const { list } = open()
    void list.refresh()
    const startedAt = Date.now()
    await page.pass(1000)
    followAll()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50?'])
    expect(rereads.startedAt(standsFor())).toBeWithin(startedAt - 1000, startedAt + 1000)

    change(500)
    mark()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50?', 'all 0+50!'])
    expect(list.rows.value[0]?.title).toBe('changed')
  })

  test('one that is being read is waited for, and a change meanwhile is read after it', async () => {
    takes = 1000
    const { list } = open()
    void list.refresh()
    await page.pass(500)
    followAll()
    expect(reading()).toBe(true)
    change(500)
    mark()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50?', 'all 0+50!'])
    expect(list.rows.value[0]?.title).toBe('changed')
  })

  test('one that says nothing of its tables is there for the inspection, and is not read again', async () => {
    const { list } = open({ live: undefined })
    void list.refresh()
    await page.pass(1000)
    followAll()
    await page.pass(60_000)
    expect(standsFor().queryKey).toEqual(['useList', '/api/claims'])
    expect(asked).toHaveLength(1)
  })

  test('one that has failed: the screen is behind until it is read', async () => {
    fails = down()
    const { list } = open()
    void list.refresh()
    await page.pass(1000)
    followAll()
    expect(rereads.isBehind()).toBe(true)
    fails = undefined
    void list.retry()
    await page.pass(1000)
    expect(rereads.isBehind()).toBe(false)
  })
})

describe('a read', () => {
  test('of several portions says of each whose it is, and keeps the rows in their places', async () => {
    const { list } = await rested()
    for (let pages = 1; pages < 6; pages += 1) await list.loadMore()
    expect(
      asked.every((one) => one.endsWith('?')),
      'the next pages are none of it',
    ).toBe(true)
    asked.length = 0
    list.nearTop.value = false
    takes = 10
    change(230)
    rows = [{ id: 501, title: 'new' }, ...rows]
    mark()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+200!', 'all 200+101!'])
    expect(list.rows.value.map(({ id }) => id)).toEqual(Array.from({ length: 300 }, (_, at) => 500 - at))
    expect(list.rows.value.find(({ id }) => id === 230)?.title).toBe('changed')
    expect(list.pendingHeadCount.value).toBe(1)
  })

  test('another selection brings what waits, and the tables of `live` are those of the moment', async () => {
    const live = shallowRef(['claims'])
    const { query } = await rested({ live: () => live.value, every: 30 })
    mark()
    await page.pass(100)
    expect(asked).toEqual(['all 0+50!'])
    mark()
    await page.pass(1000)
    query.value = { only: 'open' }
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50!', 'open 0+50'])

    live.value = ['partners']
    mark()
    await page.pass(60_000)
    expect(asked).toHaveLength(2)
    mark('partners')
    await page.pass(60_000)
    expect(asked).toHaveLength(3)
  })

  test('the person who chooses another filter does not wait in the line of the marks', async () => {
    const { query } = await rested()
    takes = 1000
    mark()
    await page.pass(500)
    query.value = { only: 'open' }
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50!', 'open 0+50'])
  })

  test('two lists of one address are two; a sentence and a silent list hear nothing', async () => {
    await rested()
    await rested()
    await rested({ live: 'changes with a release' })
    await rested({ live: undefined })
    asked.length = 0
    mark()
    lose()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50!', 'all 0+50!'])
  })

  test('neither a return to the tab nor a restored network reads a list, and a cleared cache does not make it deaf', async () => {
    const { list } = await rested()
    client.getQueryCache().onFocus()
    client.getQueryCache().onOnline()
    page.show(false)
    page.show(true)
    await page.pass(60_000)
    expect(asked).toEqual([])

    /* In the middle of a read. */
    takes = 1000
    void list.refreshHead()
    await page.pass(100)
    client.clear()
    await page.pass(2000)
    void list.refreshHead()
    await page.pass(60_000)
    mark()
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50', 'all 0+50', 'all 0+50!'])
  })

  test('a hidden tab reads once it is shown', async () => {
    await rested()
    page.show(false)
    mark()
    mark()
    await page.pass(60_000)
    expect(asked).toEqual([])
    page.show(true)
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50!'])
  })
})

describe('an edit of the person’s own', () => {
  test.each([
    [
      'its echo waits for the end of the window',
      (list: ReturnType<typeof open>['list']) => list.updateRow(({ id }) => id === 500, { title: 'mine' }),
    ],
    [
      'what a message tells of is not dropped',
      (list: ReturnType<typeof open>['list']) => list.suspendInvalidation(700, { drop: true }),
    ],
  ])('%s, and is read once', async (_, edit) => {
    const { list } = await rested()
    edit(list)
    change(499)
    mark()
    await page.pass(690)
    expect(asked).toEqual([])
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50!'])
    expect(list.rows.value[1]?.title).toBe('changed')
  })

  test('another selection within the window brings it, and a list that has gone asks for nothing', async () => {
    const { list, query, scope } = await rested()
    list.suspendInvalidation(700)
    mark()
    await page.pass(100)
    query.value = { only: 'open' }
    await page.pass(60_000)
    expect(asked).toEqual(['open 0+50'])

    list.suspendInvalidation(700)
    mark()
    await page.pass(100)
    scope.stop()
    await page.pass(60_000)
    expect(asked).toHaveLength(1)
    expect(client.getQueryCache().getAll()).toEqual([])
  })
})

describe('a list that could not be read', () => {
  test('is the strip’s, the screen is behind, and the change is read in half a minute', async () => {
    const { list } = await rested({ ownFailure: false })
    fails = down()
    change(500)
    mark()
    await page.pass(1000)
    expect(asked).toHaveLength(1)
    expect(rereads.isBehind()).toBe(true)
    expect([...directReads].map((read) => read.error())).toEqual([fails])
    /* Told once, by the list. */
    expect(
      client
        .getQueryCache()
        .getAll()
        .map(({ state }) => state.status),
    ).toEqual(['success'])
    expect(failures).toEqual([])
    /* It fails again, and is not given up. */
    await page.pass(31_000)
    expect(asked).toHaveLength(2)
    fails = undefined
    await page.pass(31_000)
    expect(asked).toHaveLength(3)
    expect(rereads.isBehind()).toBe(false)
    expect(list.rows.value[0]?.title).toBe('changed')
  })

  test('read by the strip first, it is not read a second time', async () => {
    await rested()
    fails = down()
    mark()
    await page.pass(1000)
    fails = undefined
    for (const read of directReads) void read.retry(false)
    await page.pass(120_000)
    expect(asked).toHaveLength(2)
    expect(rereads.isBehind()).toBe(false)
  })

  test('a refusal is an answer: nobody repeats it', async () => {
    await rested()
    fails = Object.assign(new Error('403'), { statusCode: 403, status: 403 })
    lose()
    await page.pass(120_000)
    expect(asked).toHaveLength(1)
    expect(rereads.isBehind()).toBe(false)
    expect(failures).toEqual([])
  })
})

describe('kept alive', () => {
  const turn = (isShown: boolean) => {
    for (const list of liveLists.keys()) liveLists.set(list, isShown)
  }

  test('out of sight it does not hold the screen back, and in sight again it reads what was told meanwhile', async () => {
    await rested()
    turn(false)
    turn(true)
    await page.pass(60_000)
    expect(asked).toEqual([])

    turn(false)
    lose()
    await page.pass(60_000)
    expect(asked).toEqual([])
    expect(rereads.isBehind()).toBe(false)
    turn(true)
    await page.pass(60_000)
    expect(asked).toEqual(['all 0+50'])
  })
})
