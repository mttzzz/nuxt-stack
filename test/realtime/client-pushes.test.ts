import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { type QueryClient, QueryObserver } from '@tanstack/vue-query'

import { createQueryClient } from '../../src/query/index.ts'
import { createKept, type Kept } from '../../src/realtime/client/kept.ts'
import { createPushes, type Pushes, type PushesOptions } from '../../src/realtime/client/pushes.ts'
import { createRereads, type Rereads } from '../../src/realtime/client/rereads.ts'
import { type Difference, differenceOf, printOf, stateOf } from '../../src/realtime/difference.ts'
import { STATE_HEADER } from '../../src/realtime/headers.ts'
import { CHANNEL_HEADER, JOIN_HEADER, PUSH, type Push } from '../../src/realtime/protocol.ts'
import { startPage } from './client-page.ts'

/* A tab with one list against a server of three lines: what it asks for and what it shows. */

const URL_ = 'http://portal.example.com/api/list'
const ITEM = '~query/all/12345678-list'

let page: ReturnType<typeof startPage>
let client: QueryClient
let rereads: Rereads
let kept: Kept
let pushes: Pushes
/** What the server would answer now. */
let answer: { rows: { id: number; n: number }[] }
let asked: number
let channel: Parameters<NonNullable<ReturnType<PushesOptions['connection']>>['watch']>[1] | undefined
let left: number
/** What a pod says to the question for a pass, and how often it was asked. */
let pass: () => Response
let questions: number
let observer: QueryObserver<typeof answer>
let run: number
let pause: number
let takes: number
let stopShowing: () => void

const list = (...all: number[]) => ({ rows: all.map((n, id) => ({ id, n, title: 'x'.repeat(100) })) })
const stateNow = () => stateOf(answer)!
const shown = () => client.getQueryData<typeof answer>(['list'])!.rows.map(({ n }) => n)

beforeEach(async () => {
  page = startPage()
  client = createQueryClient({ staleTime: Number.POSITIVE_INFINITY, refetchOnReturn: false, retries: 0 })
  rereads = createRereads(client, page.clock)
  kept = createKept()
  channel = undefined
  asked = left = takes = questions = 0
  pass = () => new Response(null, { status: 204, headers: { [JOIN_HEADER]: 'pass' } })
  run = 20
  pause = 100
  answer = list(1, 2, 3)
  pushes = createPushes({
    client,
    kept,
    rereads,
    clock: page.clock,
    async ask(url, { headers }) {
      expect([url, new Headers(headers).get(JOIN_HEADER)]).toEqual([URL_, ITEM])
      questions += 1
      return pass()
    },
    connection: () => ({
      watch(item, on) {
        expect(item).toBe(ITEM)
        channel = on
        return () => {
          channel = undefined
          left += 1
        }
      },
    }),
  })
  observer = new QueryObserver<typeof answer>(client, {
    queryKey: ['list'],
    async queryFn() {
      const { query } = rereads.leaving()!
      const response = await kept.read(query, URL_, async (held) => {
        asked += 1
        const state = stateNow()
        const said = new Response(held === state.name ? null : JSON.stringify(answer), {
          status: held === state.name ? 204 : 200,
          headers: {
            [STATE_HEADER]: `${held === state.name ? 'same' : 'whole'} ${state.name}`,
            [CHANNEL_HEADER]: `${ITEM} claims,partners`,
            'server-timing': `run;dur=${String(run)}, rest;dur=100, push;dur=${String(pause)}`,
          },
        })
        if (takes > 0) await new Promise((resolve) => setTimeout(resolve, takes))
        pushes.answered(query, URL_, said.headers)
        return said
      })
      return response.json()
    },
    meta: { live: ['claims', 'partners', 'users'] },
  })
  stopShowing = observer.subscribe(() => {})
  await page.pass(5000)
  channel!.joined()
  await page.pass(5000)
  asked = 0
})
afterEach(() => {
  stopShowing()
  pushes.stop()
  rereads.stop()
  client.clear()
  page.stop()
})

const mark = (at: string, table = 'claims') =>
  rereads.mark((query) => !pushes.hasSeen(query, table, at), {
    isPushed: (query) => pushes.isAwaited(query, table, at),
  })
/** The server has changed to `next`; what its pod would send. */
function change(next: typeof answer, at: string): Push {
  const before = printOf(stateNow())
  answer = next
  const text = differenceOf(before, stateNow())
  return { at, to: stateNow().name, ...(text && { difference: JSON.parse(text) as Difference }) }
}
const push = (d: Push) => channel!.message({ t: PUSH, d })

test('after joining it reads once more: what has changed in between was pushed to nobody here', async () => {
  answer = list(1, 2, 4)
  channel!.joined()
  await page.pass(200)
  expect([asked, shown()]).toEqual([1, [1, 2, 4]])
})

describe('a push and its mark', () => {
  test('the push first, or the mark first: the new rows are shown, and nothing is asked', async () => {
    push(change(list(1, 2, 5), '7:101:101:'))
    mark('7:100')
    await page.pass(3000)
    expect([asked, shown()]).toEqual([0, [1, 2, 5]])

    mark('7:105')
    await page.pass(100)
    push(change(list(1, 2, 6), '7:106:106:'))
    await page.pass(3000)
    expect([asked, shown()]).toEqual([0, [1, 2, 6]])
  })

  test('nothing has changed here: the push says so, and covers the mark', async () => {
    mark('7:100')
    push({ at: '7:101:101:', to: stateNow().name })
    await page.pass(3000)
    expect(asked).toBe(0)
  })

  test('a push that has not seen the transaction of the mark does not count', async () => {
    /* 103 was opened first and is committed last. */
    push(change(list(1, 2, 5), '7:103:106:103'))
    await page.pass(200)
    answer = list(1, 9, 5)
    mark('7:103')
    await page.pass(3000)
    expect([asked, shown()]).toEqual([1, [1, 9, 5]])
  })

  test('nor does it when the mark has come before it', async () => {
    mark('7:103')
    push(change(list(1, 2, 5), '7:103:106:103'))
    await page.pass(200)
    expect([asked, shown()]).toEqual([0, [1, 2, 5]])
    answer = list(1, 9, 5)
    await page.pass(3000)
    expect([asked, shown()]).toEqual([1, [1, 9, 5]])
  })

  test('a push that does not come is waited for by the price of the run, and the channel is left', async () => {
    run = 200
    channel!.joined()
    await page.pass(5000)
    asked = 0
    answer = list(1, 2, 5)
    mark('7:100')
    /* The pause of the pod, 500 for its look and twice the run. */
    await page.pass(950)
    expect(asked).toBe(0)
    await page.pass(120)
    expect([asked, shown()]).toEqual([1, [1, 2, 5]])
    expect(left).toBe(1)
  })

  test('however dear the run, no longer than a second and a half', async () => {
    run = 100_000
    channel!.joined()
    await page.pass(5000)
    asked = 0
    mark('7:100')
    await page.pass(1700)
    expect(asked).toBe(1)
  })

  test('under a stream of changes the pod rests between two pushes, and the tab knows it', async () => {
    pause = 1000
    channel!.joined()
    await page.pass(5000)
    asked = 0
    push(change(list(1, 2, 5), '7:101:101:'))
    await page.pass(50)
    mark('7:105')
    await page.pass(1500)
    expect(asked).toBe(0)
    push(change(list(1, 2, 6), '7:106:106:'))
    await page.pass(2000)
    expect([asked, shown()]).toEqual([0, [1, 2, 6]])
  })

  test('what does not fit is read at once', async () => {
    mark('7:100')
    await page.pass(50)
    const { at, to } = change(list(7, 8, 9), '7:101:101:')
    push({ at: at!, to: to! })
    await page.pass(150)
    expect([asked, shown()]).toEqual([1, [7, 8, 9]])
  })

  test('a run that has failed, and a difference from another state: read at once', async () => {
    mark('7:100')
    push({})
    await page.pass(150)
    expect(asked).toBe(1)

    await page.pass(1000)
    answer = list(1, 1, 1)
    push(change(list(2, 2, 2), '7:106:106:'))
    await page.pass(150)
    expect([asked, shown()]).toEqual([2, [2, 2, 2]])
  })

  test('a table the server does not push for is read as ever', async () => {
    mark('7:100', 'users')
    await page.pass(200)
    expect(asked).toBe(1)
  })
})

test('a push that meets a read on its way is not laid under its older answer', async () => {
  takes = 500
  void client.refetchQueries({ queryKey: ['list'] })
  await page.pass(100)
  push(change(list(1, 2, 5), '7:101:101:'))
  mark('7:100')
  await page.pass(300)
  expect(shown()).toEqual([1, 2, 3])
  await page.pass(3000)
  /* The answer was older, and the push goes on from it. */
  expect([asked, shown()]).toEqual([1, [1, 2, 5]])

  void client.refetchQueries({ queryKey: ['list'] })
  const before = printOf(stateNow())
  answer = list(1, 2, 6)
  await page.pass(100)
  const { name } = stateNow()
  /* The answer is as new as the push. */
  push({ at: '7:111:111:', to: name, difference: JSON.parse(differenceOf(before, stateNow())!) })
  mark('7:110')
  await page.pass(3000)
  expect([asked, shown()]).toEqual([2, [1, 2, 6]])
})

describe('the channel is left', () => {
  test('when the pod says it is over, and what was waited for is read', async () => {
    mark('7:100')
    push({ isOver: true })
    await page.pass(200)
    expect([asked, left]).toEqual([1, 1])
  })

  test('when nobody looks: the page is hidden, or the list has left it', async () => {
    page.show(false)
    expect(left).toBe(1)
    page.show(true)
    mark('7:100')
    await page.pass(200)
    expect([asked, channel === undefined]).toEqual([1, false])
    stopShowing()
    expect(left).toBe(2)
  })

  test('when the pass is refused; the marks go on, and for a minute nobody asks for another', async () => {
    channel!.left()
    for (let turn = 0; turn < 5; turn += 1) {
      mark('7:100')
      await page.pass(10_000)
    }
    expect([asked, channel]).toEqual([5, undefined])
    await page.pass(10_000)
    mark('7:200')
    await page.pass(200)
    expect([asked, channel === undefined]).toEqual([6, false])
  })
})

describe('the question for a pass', () => {
  test('answered with one: nothing is read', async () => {
    expect(await channel!.passOf()).toBe('pass')
    await page.pass(1000)
    expect([questions, asked]).toEqual([1, 0])
  })

  test.each([401, 403, 404])('%i is a refusal, and the page has to know', async (status) => {
    pass = () => new Response(null, { status })
    expect(await channel!.passOf()).toBeUndefined()
    await page.pass(1000)
    expect(asked).toBe(1)
  })

  test.each([200, 204, 429, 503])('%i without a pass is none: no channel here, and no read', async (status) => {
    pass = () => new Response(status === 204 ? null : JSON.stringify(answer), { status })
    expect(await channel!.passOf()).toBeUndefined()
    channel!.left()
    await page.pass(5000)
    expect([questions, asked, channel]).toEqual([1, 0, undefined])
  })
})

describe('a query that is switched off', () => {
  const turn = (isOn: boolean) => observer.setOptions({ ...observer.options, enabled: isOn })

  test('leaves its channel, and is not shown a former push when it is switched on', async () => {
    const { message } = channel!
    turn(false)
    expect(left).toBe(1)
    message({ t: PUSH, d: change(list(1, 2, 5), '7:101:101:') })
    mark('7:100')
    await page.pass(1000)
    answer = list(1, 2, 6)
    mark('7:102')
    await page.pass(1000)
    expect(asked).toBe(0)
    turn(true)
    await page.pass(200)
    expect([asked, shown()]).toEqual([1, [1, 2, 6]])
  })

  test('without a word of it, by a function: the push is not kept either', async () => {
    let isOn = true
    observer.setOptions({ ...observer.options, enabled: () => isOn })
    expect(left).toBe(0)
    isOn = false
    push(change(list(1, 2, 5), '7:101:101:'))
    expect(left).toBe(1)
    answer = list(1, 2, 6)
    await page.pass(1000)
    isOn = true
    void observer.refetch()
    await page.pass(200)
    expect([asked, shown()]).toEqual([1, [1, 2, 6]])
  })

  test('what was pushed for a read that has not begun is not the answer to a later one', async () => {
    kept.confirm(client.getQueryCache().find({ queryKey: ['list'] })!, stateNow().name)
    await page.pass(100)
    answer = list(1, 2, 6)
    void client.refetchQueries({ queryKey: ['list'] })
    await page.pass(200)
    expect([asked, shown()]).toEqual([1, [1, 2, 6]])
  })
})

describe('while a change of the person is not saved', () => {
  const save = (ms: number) =>
    void client
      .getMutationCache()
      .build(client, {
        mutationFn: () => new Promise((resolve) => setTimeout(resolve, ms)),
        onMutate: () => client.setQueryData(['list'], list(9, 2, 3)),
      })
      .execute(undefined)

  test('a push does not take it back, and is shown after it; however long it takes, the channel is kept', async () => {
    save(5000)
    await page.settle()
    mark('7:100')
    push(change(list(1, 2, 5), '7:101:101:'))
    mark('7:101')
    push(change(list(1, 2, 6), '7:103:103:'))
    mark('7:102')
    await page.pass(4900)
    expect([asked, shown()]).toEqual([0, [9, 2, 3]])
    await page.pass(200)
    expect([asked, left, shown()]).toEqual([0, 0, [1, 2, 6]])
  })

  test('the channel is left meanwhile: what was held is read', async () => {
    save(1000)
    await page.settle()
    push(change(list(1, 2, 5), '7:101:101:'))
    pushes.clear()
    await page.pass(900)
    expect([asked, shown()]).toEqual([0, [9, 2, 3]])
    await page.pass(300)
    expect([asked, shown()]).toEqual([1, [1, 2, 5]])
  })
})

test('there and back again, and the first push comes last: it is older than what is seen', async () => {
  const there = change(list(1, 2, 5), '7:101:101:')
  const back = change(list(1, 2, 3), '7:102:102:')
  push(back)
  await page.pass(100)
  push(there)
  await page.pass(3000)
  expect([asked, shown()]).toEqual([0, [1, 2, 3]])
})
