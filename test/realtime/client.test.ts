import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { QueryClient } from '@tanstack/vue-query'
import { integer, pgTable, varchar } from 'drizzle-orm/pg-core'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { mergeChanges } from '../../src/realtime/changes/merge.ts'
import { differenceOf, printOf, stateOf } from '../../src/realtime/difference.ts'
import { type Circle, type Frame, PUSH } from '../../src/realtime/protocol.ts'
import { sumsOf } from '../../src/realtime/sums.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { type Stand, startStand, until } from './client-stand.ts'

/* A portal's production build in the engines, against the real gate and the real Centrifugo. */

setDefaultTimeout(60_000)

interface Probe {
  applied: number[]
  rang: number[]
  states: string[]
  starts: boolean[]
  phase: () => string | undefined
  state: () => { is: string; since?: number; isStarting?: true }
  poison: number
  /** What `watchSession` would have told the person. */
  notices: string[]
  revive: () => void
  queries: QueryClient
  readSession: () => Promise<void>
  rights: () => string[] | undefined
  mutate: (ms: number) => Promise<unknown>
}
const probe = <Result>(page: Page, read: (probe: Probe) => Result): Promise<Result> =>
  page.evaluate(`(${String(read)})(window.probe)`)

let stand: Stand
beforeAll(async () => {
  stand = await startStand()
}, 180_000)
afterAll(() => stand?.stop())

/** Two passes of one second may be the same text: from now on a new one is told from the former. */
const nextSecond = (): Promise<void> => Bun.sleep(1010 - (Date.now() % 1000))

const LIVE = ['claims', 'user', 'shifts', 'notices']
const names = (reads: { name: string }[]): string[] => reads.map(({ name }) => name).toSorted()

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  const contexts: BrowserContext[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    stand.network.blocked.clear()
    stand.network.hold = undefined
    stand.network.isMute = false
    stand.network.delayMs = 0
    stand.network.passStatus = undefined
    stand.network.itemStatus = undefined
    stand.network.isCaptive = false
    stand.network.isPassSilent = false
    stand.network.areReadsDown = false
    stand.network.holdSession = undefined
    await stand.set({ delays: {} })
    await Promise.all(contexts.splice(0).map((context) => context.close()))
    await until(() => stand.links.size === 0, 'все соединения закрыты')
  })

  async function open(options: Parameters<Stand['openTab']>[1] = {}) {
    const tab = await stand.openTab(browser, { path: '/?seeded', ...options })
    contexts.push(tab.context)
    let from = 0
    const own = {
      ...tab,
      circle: `user/${tab.user}` as Circle,
      /** Read since the last `forget`. */
      reads: async () => (await stand.reads(tab.user)).slice(from),
      async forget() {
        from = (await stand.reads(tab.user)).length
      },
      phase: () => probe(tab.page, ({ phase }) => phase()),
      turns: (next: string) => until(async () => (await own.phase()) === next, `фаза ${next}`),
      emit: (type: string) =>
        tab.page.evaluate((event) => {
          if (event === 'freeze' || event === 'resume') document.dispatchEvent(new Event(event))
          else if (event.startsWith('page')) window.dispatchEvent(new PageTransitionEvent(event, { persisted: true }))
          else window.dispatchEvent(new Event(event))
        }, type),
      show: (isShown: boolean) =>
        tab.page.evaluate(
          (visibility) => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
            document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
          },
          isShown ? 'visible' : 'hidden',
        ),
    }
    if (options.isOn !== false) {
      /* The first reads and what the connection brings are over. */
      await until(async () => (await own.reads()).length >= 5, 'первые чтения')
      await Bun.sleep(100)
      await own.forget()
    }
    return own
  }

  /** The requests a tab makes after one message. */
  async function readsAfter(tab: Awaited<ReturnType<typeof open>>, send: () => Promise<unknown>, ms = 1500) {
    await tab.forget()
    await send()
    await Bun.sleep(ms)
    return tab.reads()
  }

  test('only live queries name a state', async () => {
    const states: Record<string, string | undefined> = {}
    const tab = await stand.openTab(browser, {
      async prepare(page) {
        page.on('request', (request) => {
          const { name } = /\/api\/read\/(?<name>\w+)/u.exec(request.url())?.groups ?? {}
          if (name !== undefined) states[name] ??= request.headers()['x-realtime-state'] ?? 'nothing'
        })
      },
    })
    contexts.push(tab.context)
    expect(states).toEqual({ claims: 'none', user: 'none', shifts: 'none', notices: 'none', countries: 'nothing' })
  })

  test('a read after a mark brings what has changed, and `queryFn` gets the whole answer', async () => {
    const rowsOf = (...changed: number[]) =>
      Array.from({ length: 20 }, (_, id) => ({
        id,
        title: changed.includes(id) ? `new ${String(id)}` : `row ${String(id)}`,
        note: 'x'.repeat(50),
      }))
    const titles = (rows: { title: string }[]): string => rows.map(({ title }) => title).join()
    await stand.set({ rows: rowsOf() })
    const answers: { way: string | undefined; status: number; bytes: number }[] = []
    const tab = await stand.openTab(browser, {
      path: '/rows',
      async prepare(page) {
        page.on('response', async (response) => {
          if (!response.url().endsWith('/api/rows')) return
          const at = answers.push({
            way: response.headers()['x-realtime-state']?.split(' ')[0],
            status: response.status(),
            bytes: 0,
          })
          if (response.status() === 200) answers[at - 1]!.bytes = (await response.body()).length
        })
      },
    })
    contexts.push(tab.context)
    const shows = (rows: { title: string }[]) =>
      until(
        async () => (await tab.page.getByTestId('titles').textContent()) === `${tab.user}: ${titles(rows)}`,
        'строки на экране',
      )
    const next = async (rows: object[]) => {
      const { length } = answers
      await stand.set({ rows })
      await stand.publish(`user/${tab.user}`, { t: 'claims', n: 1 })
      await until(() => answers.length > length, 'чтение после отметки')
    }
    await shows(rowsOf())
    /* Without positions the page is read once more after the connection. */
    await until(() => answers.length === 2, 'чтение после соединения')

    await next(rowsOf(3))
    await shows(rowsOf(3))
    await next([rowsOf(3, 7)[7]!, ...rowsOf(3).filter(({ id }) => id !== 7)])
    await shows([rowsOf(3, 7)[7]!, ...rowsOf(3).filter(({ id }) => id !== 7)])
    expect(answers.map(({ way, status }) => [way, status])).toEqual([
      ['whole', 200],
      ['same', 204],
      ['difference', 200],
      ['difference', 200],
    ])
    expect(answers[0]!.bytes).toBeGreaterThan(1500)
    expect(answers[2]!.bytes).toBeLessThan(250)
    expect(tab.problems).toEqual([])
  })

  test('a query that is pushed: joined with a pass, shown without a read, left with the page', async () => {
    const rowsOf = (last: number) =>
      Array.from({ length: 20 }, (_, id) => ({
        id,
        title: id === 19 ? `n${String(last)}` : 'row',
        note: 'x'.repeat(50),
      }))
    const circle: Circle = 'item/~query/group/team/12345678-rows'
    const user = 'watcher'
    const { token } = await stand.call('itemToken', { user, circle, seconds: 60, joinSeconds: 5 })
    await stand.set({ rows: rowsOf(1), channel: `${circle.slice('item/'.length)} claims`, joins: [token] })
    const tab = await stand.openTab(browser, { path: '/rows', user })
    contexts.push(tab.context)
    const listeners = async () => (await stand.call('listeners', { circles: [circle] })).counts[0]
    const shows = (last: number) =>
      until(
        async () => (await tab.page.getByTestId('titles').textContent())?.endsWith(`n${String(last)}`) === true,
        `строка ${String(last)}`,
      )
    await until(async () => (await listeners()) === 1, 'вкладка в канале')
    await Bun.sleep(500)

    let asked = 0
    tab.page.on('request', (request) => {
      if (request.url().endsWith('/api/rows')) asked += 1
    })
    const stateOfRows = (last: number) => stateOf({ whose: user, rows: rowsOf(last) })!
    const difference = JSON.parse(differenceOf(printOf(stateOfRows(1)), stateOfRows(2))!)
    /* The mark first, as from the pod that has told of the change sooner than another has read. */
    await stand.publish('group/team', { t: 'claims', d: { at: '7:100' } })
    await stand.publish(circle, { t: PUSH, d: { at: '7:101:101:', to: stateOfRows(2).name, difference } })
    await shows(2)
    await Bun.sleep(1500)
    expect(asked).toBe(0)

    /* The pod has died: a mark, and no push. The page reads, and does not come back to the channel without a pass. */
    await stand.set({ rows: rowsOf(3) })
    await stand.publish('group/team', { t: 'claims', d: { at: '7:200' } })
    await shows(3)
    await until(async () => (await listeners()) === 0, 'вкладка ушла из канала')
    await stand.set({ channel: '' })
    expect(tab.problems).toEqual([])
  })

  describe('a change', () => {
    test('one message costs one read of each query that names the table, marked for the server and past the caches', async () => {
      const tab = await open()
      const reads = await readsAfter(tab, () => stand.publish('all', { t: 'claims', d: { ids: ['17'] } }))
      expect(reads).toEqual([{ name: 'claims', user: tab.user, isCaused: true, cache: 'max-age=0' }])

      expect(
        names(await readsAfter(tab, () => stand.publish('group/team', { t: 'users', d: { ids: ['7'] } }))),
      ).toEqual(['user'])
      expect(await readsAfter(tab, () => stand.publish('group/team', { t: 'users', d: { ids: ['8'] } }))).toEqual([])
      expect(await readsAfter(tab, () => stand.publish(tab.circle, { t: 'unheard-of' }))).toEqual([])
      expect(tab.problems).toEqual([])
    })

    test('a write that leaves in the task of a read carries nothing of it', async () => {
      const tab = await open()
      const sent: Record<string, (string | undefined)[]> = {}
      tab.page.on('request', (request) => {
        const headers = request.headers()
        const own = (sent[request.method()] ??= [])
        own.push(headers['x-realtime-read'], headers['x-realtime-state'])
      })
      await probe(tab.page, ({ queries }) => {
        const stop = queries.getQueryCache().subscribe(({ type, query }) => {
          if (type !== 'updated' || query.queryKey[0] !== 'claims' || query.state.fetchStatus !== 'fetching') return
          stop()
          /* `queryFn` is called right after its listeners. */
          queueMicrotask(() => {
            void fetch('/api/stand', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
          })
        })
      })
      await stand.publish(tab.circle, { t: 'claims' })
      await until(() => sent.GET !== undefined && sent.POST !== undefined, 'чтение и запись')
      expect(sent.POST).toEqual([undefined, undefined])
      expect(sent.GET).toEqual(['1', expect.any(String)])
    })

    test('a lost message: everything live is read again, and nothing else', async () => {
      const tab = await open()
      expect(names(await readsAfter(tab, () => stand.publish('all', { t: '@resync' })))).toEqual(LIVE.toSorted())
    })

    test('told by the gate that the engine was back: passed over by a tab that was renewed for it since, by no other', async () => {
      const tab = await open()
      /* Past the gate, which lets no portal say `within`. */
      const resync = async (within?: number) => {
        const answer = await fetch(`${stand.kit.api}/api/publish`, {
          method: 'POST',
          headers: { 'x-api-key': stand.kit.apiKey },
          body: JSON.stringify({ channel: 'all:my-app', data: { t: '@resync', within } }),
        })
        expect(answer.status).toBe(200)
      }
      const renew = async (...why: Parameters<Stand['cut']>) => {
        stand.cut(...why)
        await tab.turns('dialing')
        await tab.turns('live')
        await Bun.sleep(300)
      }
      await renew(3010, 'insufficient state')
      expect(await readsAfter(tab, () => resync(5000))).toEqual([])
      /* The connection is older than the return of the engine; and a loss of another kind. */
      expect(names(await readsAfter(tab, () => resync(100)))).toEqual(LIVE.toSorted())
      expect(names(await readsAfter(tab, () => resync()))).toEqual(LIVE.toSorted())

      await renew()
      expect(names(await readsAfter(tab, () => resync(5000)))).toEqual(LIVE.toSorted())
    })

    test('a read in flight is repeated once', async () => {
      const tab = await open()
      await stand.set({ delays: { claims: 1000 } })
      await stand.publish(tab.circle, { t: 'claims' })
      await until(async () => (await tab.reads()).length === 1, 'чтение ушло')
      await stand.publish(tab.circle, { t: 'claims' })
      await Bun.sleep(3500)
      expect(names(await tab.reads())).toEqual(['claims', 'claims'])
    })

    test('a hidden tab reads nothing until it is shown', async () => {
      const tab = await open()
      await tab.show(false)
      const reads = await readsAfter(tab, async () => {
        await stand.publish(tab.circle, { t: 'claims' })
        await stand.publish(tab.circle, { t: 'claims' })
      })
      expect(reads).toEqual([])
      await tab.show(true)
      await until(async () => names(await tab.reads()).includes('claims'), 'чтение после показа')
      await Bun.sleep(500)
      expect(names(await tab.reads())).toEqual(['claims', 'countries'])
    })

    test('a component hears every message of its topic', async () => {
      const tab = await open()
      await stand.publish(tab.circle, { t: 'shifts', d: { group: 'a' } })
      await stand.publish(tab.circle, { t: 'shifts', d: { group: 'b' } })
      await tab.page.getByText('a,b', { exact: true }).waitFor()
      await until(async () => names(await tab.reads()).join() === 'shifts', 'и запрос перечитан')
    })
  })

  describe('a query that says through whose circle its rows come', () => {
    let people = 0
    const openPlaces = () => open({ user: `places-${engine}-${String((people += 1))}`, path: '/places?seeded' })
    const change = (...to: Circle[]) => stand.publish(to, { t: 'tasks', d: { ids: ['1'] } })

    test('a message through another circle does not concern it; through its own, `all` and an open record it does', async () => {
      const tab = await openPlaces()
      const after = async (...to: Circle[]) => names(await readsAfter(tab, () => change(...to)))
      expect(await after('group/north')).toEqual(['any', 'both', 'lost', 'north'])
      expect(await after('group/south')).toEqual(['any', 'both', 'lost', 'south'])
      expect(await after(tab.circle)).toEqual(['any', 'lost'])
      expect(await after('all')).toEqual(['any', 'both', 'lost', 'north', 'south'])
      expect(await after('item/tasks/7')).toEqual(['any', 'both', 'lost', 'north', 'south'])
      /* The circle nobody has given to the person: the page renews itself, and one word says why so often. */
      expect(tab.problems).toEqual([expect.stringContaining('group/elsewhere')])
    })

    test('a row that goes from one circle to the other is told to both sides', async () => {
      const tasks = pgTable('tasks', { id: integer().primaryKey(), place: varchar().notNull() })
      const tables = defineTables({ tasks: watch(tasks, ['id', 'place'], ({ place }) => [`group/${place}`]) })
      /* What the trigger writes of such an update: the row as it was and as it is. */
      const rows = [
        { id: 1, place: 'north' },
        { id: 1, place: 'south' },
      ]
      const fail = (...why: unknown[]) => {
        throw new Error(why.join(' '))
      }
      const messages = mergeChanges(tables, [['tasks', rows]], fail, fail)
      const tab = await openPlaces()
      expect(names(await readsAfter(tab, () => stand.call('publish', { messages })))).toEqual([
        'any',
        'both',
        'lost',
        'north',
        'south',
      ])
    })

    test('a loss of its circle concerns it, a loss of another does not', async () => {
      const tab = await openPlaces()
      const after = async (to: Circle) => names(await readsAfter(tab, () => stand.publish(to, { t: '@resync' })))
      expect(await after('group/north')).toEqual(['any', 'both', 'lost', 'north'])
      expect(await after('all')).toEqual(['any', 'both', 'lost', 'north', 'south'])
    })

    test('a mark told to a list of circles comes to the query of each, and once to the others', async () => {
      const tab = await openPlaces()
      const tell = (...to: Circle[]) =>
        stand.publish(to, { t: 'shifts', d: { group: 'a' }, i: to.join() } satisfies Frame)
      expect(names(await readsAfter(tab, () => tell('group/north', 'group/south')))).toEqual(['any', 'north', 'south'])
      expect(names(await readsAfter(tab, () => tell(tab.circle, 'group/south')))).toEqual(['any', 'south'])
    })

    test('its circle is taken from the person: from then on any row concerns it', async () => {
      const tab = await openPlaces()
      const left = await readsAfter(tab, () => stand.call('move', { user: tab.user, join: [], leave: ['group/south'] }))
      expect(names(left)).toEqual(['any', 'both', 'lost', 'north', 'south'])
      expect(names(await readsAfter(tab, () => change('group/north')))).toEqual([
        'any',
        'both',
        'lost',
        'north',
        'south',
      ])
    })
  })

  describe('a query that says which days it shows', () => {
    let people = 0
    const openDays = () => open({ user: `places-days-${engine}-${String((people += 1))}`, path: '/days?seeded' })
    const day = (text: string): number => Date.parse(text) / 86_400_000
    const change = (to: Circle, ...days: string[]) =>
      stand.publish(to, { t: 'tasks', d: { ids: ['1'], at: '1:1', ...(days.length > 0 && { days: days.map(day) }) } })
    const ALL = ['any', 'december', 'january', 'north', 'wrong']

    test('it sleeps through a change of other days, and through no other', async () => {
      const tab = await openDays()
      const after = async (...what: Parameters<typeof change>) => names(await readsAfter(tab, () => change(...what)))
      expect(await after('group/north', '2026-12-31', '2026-12-31')).toEqual(['any', 'december', 'north', 'wrong'])
      expect(await after('group/south', '2026-12-05', '2026-12-05')).toEqual(['any', 'december', 'wrong'])
      expect(await after('group/south', '2027-02-01', '2027-02-03')).toEqual(['any', 'wrong'])
      /* It has gone from one month to the other. */
      expect(await after('group/north', '2026-12-05', '2026-12-05', '2027-01-07', '2027-01-07')).toEqual(ALL)
      expect(await after('all', '2027-01-01', '2027-01-01')).toEqual(['any', 'january', 'wrong'])
    })

    test('a message without days, an open record and a loss have it read', async () => {
      const tab = await openDays()
      const after = async (send: () => Promise<unknown>) => names(await readsAfter(tab, send))
      expect(await after(() => change('group/north'))).toEqual(ALL)
      expect(await after(() => change('item/tasks/7', '2020-01-01', '2020-01-01'))).toEqual(ALL)
      expect(await after(() => stand.publish('group/north', { t: '@resync' }))).toEqual(ALL)
      expect(tab.problems).toEqual([])
    })
  })

  test('an answer that changes by the clock is read again at its moment by the clock of the server, though ours is an hour behind', async () => {
    const till = Date.now() + 8000
    const { page, context, user, problems } = await stand.openTab(browser, {
      path: `/until?till=${String(till)}`,
      prepare: (opened) =>
        opened.addInitScript(() => {
          const { now } = Date
          Date.now = () => now() - 60 * 60_000
        }),
    })
    contexts.push(context)
    await Bun.sleep(500)
    const before = (await stand.reads(user)).length
    /* Its look at the clock once a minute, without the wait. */
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await until(async () => (await stand.reads(user)).length > before, 'чтение по часам', 20_000)
    expect(Date.now() - till).toBeWithin(500, 8000)
    expect((await stand.reads(user)).at(-1)).toMatchObject({ name: 'until', isCaused: true })
    await Bun.sleep(1500)
    expect(await stand.reads(user)).toHaveLength(before + 1)
    expect(problems).toEqual([])
  })

  describe('while the connection is on, nothing is read twice', () => {
    test('returns to the tab, the network and walks between pages cost no request', async () => {
      const tab = await open()
      for (let turn = 0; turn < 5; turn += 1) {
        await tab.show(false)
        await tab.show(true)
        await tab.page.getByText('Дальше').click()
        await tab.page.getByText('Назад').click()
        await tab.page.getByTestId('version').waitFor()
      }
      const reads = await tab.reads()
      /* What is said not to be live goes by the rules of the project: `staleTime: 0`. */
      expect(names(reads).filter((name) => name !== 'countries')).toEqual([])
      expect(reads.length).toBe(10)
    })

    test('without it the rules of the project hold', async () => {
      const tab = await open()
      stand.network.passStatus = 401
      stand.cut(3500)
      await tab.turns('closed')
      await tab.show(false)
      await tab.show(true)
      await until(async () => (await tab.reads()).length >= 5, 'чтения по возврату')
      expect(names(await tab.reads())).toEqual([...LIVE, 'countries'].toSorted())
    })

    test('a page that gives no positions is read once more, one that gives them is not', async () => {
      const seeded = await open()
      const plain = await open({ path: '/' })
      await Bun.sleep(4500)
      expect(await seeded.reads()).toEqual([])
      expect(names(await plain.reads())).toEqual(LIVE.toSorted())
    })

    test('published between the reading and the connection: read again', async () => {
      const release = Promise.withResolvers<void>()
      stand.network.hold = release.promise
      const tab = await open({ isOn: false })
      await until(async () => (await tab.reads()).length === 5, 'первые чтения')
      await Bun.sleep(300)
      await stand.publish('group/team', { t: 'claims' })
      release.resolve()
      await tab.turns('live')
      await until(async () => (await tab.reads()).length === 9, 'экран перечитан')
    })
  })

  describe('data that come by themselves', () => {
    test('once and in order; one handler that throws stops nothing', async () => {
      const tab = await open()
      await probe(tab.page, (own) => {
        own.poison = 2
      })
      for (const id of [1, 2, 3]) await stand.publish(tab.circle, { t: 'notice', d: { id } })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 2), 'сообщения')
      expect(await probe(tab.page, ({ applied }) => applied)).toEqual([1, 3])
      expect(await tab.phase()).toBe('live')
      expect(await tab.reads()).toEqual([])
    })

    test('a topic that only rings', async () => {
      const tab = await open()
      await stand.publish(tab.circle, { t: 'bell', d: { id: 7 } })
      await until(() => probe(tab.page, ({ rang }) => rang.length === 1), 'звонок')
      expect(await probe(tab.page, ({ rang, applied }) => [rang, applied])).toEqual([[7], []])
      expect(tab.problems).toEqual([])
    })

    test('sent to two circles of one tab, it is applied once', async () => {
      const tab = await open()
      await stand.publish([tab.circle, 'group/team'], { t: 'notice', d: { id: 1 }, i: 'one' })
      await stand.publish(tab.circle, { t: 'notice', d: { id: 2 } })
      await until(() => probe(tab.page, ({ applied }) => applied.includes(2)), 'второе')
      await Bun.sleep(200)
      expect((await probe(tab.page, ({ applied }) => applied)).toSorted((one, other) => one - other)).toEqual([1, 2])
    })

    test('after a break what was missed comes once and in order, and only what has changed is read', async () => {
      const tab = await open()
      await stand.publish(tab.circle, { t: 'notice', d: { id: 1 } })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 1), 'первое')
      stand.cut()
      for (const id of [2, 3, 4]) await stand.publish(tab.circle, { t: 'notice', d: { id } })
      await stand.publish('group/team', { t: 'claims' })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 4), 'пропущенное')
      await stand.publish(tab.circle, { t: 'notice', d: { id: 5 } })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 5), 'новое')
      await Bun.sleep(1000)
      expect(await probe(tab.page, ({ applied }) => applied)).toEqual([1, 2, 3, 4, 5])
      expect(names(await tab.reads())).toEqual(['claims'])
    })
  })

  describe('the pass', () => {
    test('an expired one is never sent', async () => {
      const tab = await open({ prepare: (page) => page.clock.install() })
      await nextSecond()
      const before = stand.network.connects.length
      const { token } = stand.network.connects.at(-1)!
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      stand.cut()
      await tab.turns('dialing')
      /* The timer of renewal stood still with the computer. */
      await tab.page.clock.fastForward(11 * 60_000)
      stand.network.blocked.clear()
      await tab.emit('focus')
      await tab.page.clock.runFor(35_000)
      await tab.turns('live')
      const sent = stand.network.connects.slice(before).map((connect) => connect.token)
      expect(sent.length).toBeGreaterThan(0)
      expect(sent).not.toContain(token)
    })

    test('given up and taken up again: with a new one, though the former is good for minutes', async () => {
      const tab = await open()
      await nextSecond()
      const { token } = stand.network.connects.at(-1)!
      const before = stand.network.connects.length
      await tab.emit('freeze')
      await until(() => stand.links.size === 0, 'соединение закрыто')
      await tab.emit('resume')
      await tab.turns('live')
      const sent = stand.network.connects.slice(before)
      expect(sent).toMatchObject([{ isRecovering: true }])
      expect(sent[0]!.token).not.toBe(token)
      await Bun.sleep(500)
      expect(names(await tab.reads()).filter((name) => name !== 'countries')).toEqual([])
    })

    test('one from before a break longer than the history: not sent, and the next is asked for once', async () => {
      const tab = await open({ prepare: (page) => page.clock.install() })
      await nextSecond()
      const { token } = stand.network.connects.at(-1)!
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      stand.cut()
      await tab.turns('dialing')
      const [before, from] = [stand.network.connects.length, stand.network.asked.length]
      /* The minutes of the page pass in no time, and its deadline for an answer with them. */
      const answered = tab.page.waitForResponse('**/api/realtime/token')
      await tab.page.clock.fastForward(5 * 60_000)
      await tab.emit('focus')
      await answered
      await tab.page.clock.runFor(90_000)
      stand.network.blocked.clear()
      await tab.emit('focus')
      await tab.page.clock.runFor(35_000)
      await tab.turns('live')
      expect(stand.network.connects.slice(before).map((connect) => connect.token)).not.toContain(token)
      expect(stand.network.asked.slice(from).filter((path) => path === '/api/realtime/token')).toHaveLength(1)
    })

    test.each(['closed', 'left for another'])(
      'the page is %s in the middle of a handshake: nothing in its console',
      async (how) => {
        const release = Promise.withResolvers<void>()
        stand.network.hold = release.promise
        const from = stand.network.asked.length
        const tab = await open({ isOn: false })
        await until(() => stand.network.asked.slice(from).includes('/connection/websocket'), 'рукопожатие начато')
        await Bun.sleep(100)
        await (how === 'closed' ? tab.page.close({ runBeforeUnload: true }) : tab.page.goto('about:blank'))
        await Bun.sleep(300)
        release.resolve()
        expect(tab.problems).toEqual([])
      },
    )

    test('dropped in the middle of an attempt: no attempt goes without one, and the connection is with the new', async () => {
      const release = Promise.withResolvers<void>()
      stand.network.hold = release.promise
      const before = stand.network.connects.length
      const passes = () => stand.network.asked.filter((path) => path === '/api/realtime/token').length
      const asked = passes()
      const tab = await open({ isOn: false })
      await until(() => passes() === asked + 1, 'пропуск выдан')
      await Bun.sleep(300)
      await probe(tab.page, ({ revive }) => {
        revive()
      })
      await until(() => passes() === asked + 2, 'второй пропуск')
      release.resolve()
      await tab.turns('live')
      const sent = stand.network.connects.slice(before).map(({ token }) => token)
      expect(sent).not.toContain('')
    })

    test('the circles have changed: new ones are heard at once, and a break brings a tab back into them', async () => {
      const tab = await open()
      await nextSecond()
      const { token } = stand.network.connects.at(-1)!
      await stand.call('move', { user: tab.user, join: ['group/new'], leave: ['group/team'] })
      expect(names(await readsAfter(tab, () => stand.publish('group/new', { t: 'claims' })))).toContain('claims')
      stand.cut()
      await tab.turns('dialing')
      await tab.turns('live')
      expect(stand.network.connects.at(-1)!.token).not.toBe(token)
    })

    test('the circles changed while the tab was away: it does not stay in the former ones', async () => {
      const tab = await open()
      await nextSecond()
      const release = Promise.withResolvers<void>()
      stand.network.hold = release.promise
      stand.cut()
      await tab.turns('dialing')
      const before = stand.network.connects.length
      await stand.call('move', { user: tab.user, join: ['group/new'], leave: ['group/team'] })
      release.resolve()
      await until(() => stand.network.connects.length >= before + 2, 'второе подключение, с новым пропуском')
      const [first, second] = stand.network.connects.slice(before)
      expect(second!.token).not.toBe(first!.token)
    })

    test('a circle is taken away, and nothing else happens: all that is live is read again, at once', async () => {
      const tab = await open()
      const startedAt = Date.now()
      await stand.call('move', { user: tab.user, join: [], leave: ['group/team'] })
      await until(async () => (await tab.reads()).length >= 4, 'экран перечитан')
      expect(Date.now() - startedAt).toBeLessThan(1000)
      await Bun.sleep(500)
      expect(names(await tab.reads())).toEqual(LIVE.toSorted())
    })

    test('rights have changed: it comes back with a new pass and reads the screen again', async () => {
      const tab = await open()
      await nextSecond()
      const { token } = stand.network.connects.at(-1)!
      await stand.call('disconnect', { user: tab.user })
      await until(() => stand.network.connects.at(-1)!.token !== token, 'новый пропуск')
      await until(async () => (await tab.reads()).length >= 4, 'экран перечитан')
      expect(names(await tab.reads())).toEqual(LIVE.toSorted())
    })
  })

  describe('closed by the server', () => {
    test('3502, a first frame that came too late, comes back by itself', async () => {
      const tab = await open()
      const before = stand.network.connects.length
      stand.cut(3502)
      await until(() => stand.network.connects.length > before, 'новое подключение')
      await tab.turns('live')
      expect(tab.problems).toEqual([])
    })

    test('any other final code stays closed, is told once, and can be revived', async () => {
      const tab = await open()
      stand.cut(3503, 'force disconnect')
      await tab.turns('closed')
      const before = stand.network.connects.length
      await tab.emit('focus')
      await tab.show(true)
      await Bun.sleep(2500)
      expect(stand.network.connects.length).toBe(before)

      await probe(tab.page, ({ revive }) => {
        revive()
      })
      await tab.turns('live')
      stand.cut(3503, 'force disconnect')
      await tab.turns('closed')
      const told = tab.problems.filter((text) => text.includes('3503'))
      expect(told).toHaveLength(1)
      expect(told[0]).toContain('[realtime]')
    })
  })

  describe('the person', () => {
    test('nobody signed in: neither the SDK nor a request; signing out closes at once, another person has a connection of their own', async () => {
      const guest = await open({ user: null, isOn: false })
      await Bun.sleep(1000)
      expect(await probe(guest.page, ({ states }) => states)).toEqual(['off'])
      expect(stand.links.size).toBe(0)

      const tab = await open()
      const [link] = stand.links
      await tab.context.clearCookies()
      await probe(tab.page, ({ readSession }) => readSession())
      expect(await tab.phase()).toBe('closed')
      await until(() => !stand.links.has(link!), 'соединение закрыто')

      await tab.context.addCookies([{ name: 'user', value: 'another', url: stand.origin }])
      await probe(tab.page, ({ readSession }) => readSession())
      await tab.turns('live')
      expect(await readsAfter(tab, () => stand.publish(tab.circle, { t: 'claims' }))).toEqual([])
      await stand.publish('user/another', { t: 'notice', d: { id: 9 } })
      await until(() => probe(tab.page, ({ applied }) => applied.includes(9)), 'сообщение нового человека')
    })

    test.each([
      ['no gate', 204],
      ['no session', 401],
    ])('%s: off, and not asked again', async (_name, status) => {
      stand.network.passStatus = status
      const from = stand.network.asked.length
      const tab = await open({ isOn: false })
      await tab.turns('closed')
      await until(() => stand.network.asked.slice(from).includes('/api/realtime/token'), 'пропуск спрошен')
      await Bun.sleep(4000)
      expect(stand.network.asked.slice(from).filter((path) => path === '/api/realtime/token')).toHaveLength(1)
    })

    test('headers of the project stand beside every question for a pass, asked anew', async () => {
      const from = stand.network.named.length
      const tab = await open({ path: '/item/17?seeded', isOn: false })
      await tab.turns('live')
      const named = () => stand.network.named.slice(from).toSorted()
      await until(() => named().length === 2, 'оба пропуска')
      expect(named()[0]).toMatch(/^\/api\/realtime\/item key-\d$/u)
      expect(named()[1]).toMatch(/^\/api\/realtime\/token key-\d$/u)
      expect(new Set(named().map((one) => one.split(' ')[1])).size).toBe(2)
    })
  })

  test('a tab out of sight reads the number that is seen there, and nothing else', async () => {
    const tab = await open({ path: '/?seeded&number' })
    await tab.show(false)
    const send = async () => {
      await stand.publish(tab.circle, { t: 'shifts', d: { group: '7' } })
      await stand.publish(tab.circle, { t: 'claims' })
    }
    expect(names(await readsAfter(tab, send))).toEqual(['claims'])
    /* What is not live goes by the rules of the project. */
    expect(names(await readsAfter(tab, () => tab.show(true)))).toEqual(['countries', 'shifts'])
  })

  describe('what the person has written himself', () => {
    const write = (tab: { page: Page }) => probe(tab.page, ({ mutate }) => mutate(20))

    test('without a connection it is read at once: nobody will tell', async () => {
      stand.network.passStatus = 204
      const tab = await open({ isOn: false })
      await tab.turns('closed')
      await until(async () => (await tab.reads()).length >= 5, 'первые чтения')
      await Bun.sleep(300)
      expect(names(await readsAfter(tab, () => write(tab)))).toEqual(LIVE.toSorted())
    })

    test('with one it is told like any other change', async () => {
      const tab = await open()
      expect(await readsAfter(tab, () => write(tab))).toEqual([])
    })
  })

  describe('a bad network', () => {
    test('sockets do not get through: the next way is taken, and it hears', async () => {
      const path = '/connection/http_stream'
      stand.network.blocked = new Set(['websocket'])
      const from = stand.network.asked.length
      const tab = await open()
      expect(stand.network.asked.slice(from)).toContain(path)
      const hears = async () => names(await readsAfter(tab, () => stand.publish(tab.circle, { t: 'claims' })))
      expect(await hears()).toEqual(['claims'])
      /* The first ping of the server comes, and its answer goes by a request of its own: the connection outlives it. */
      await Bun.sleep(17_000)
      expect(stand.network.asked.slice(from).filter((asked) => asked === path)).toEqual([path])
      expect(stand.network.asked.slice(from)).toContain('/connection/emulation')
      expect(await hears()).toEqual(['claims'])
      await tab.page.goto('about:blank')
    })

    test('nothing gets through: no way is tried that puts the pass into an address', async () => {
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      const from = stand.network.asked.length
      const tab = await open({ isOn: false })
      const tried = () => new Set(stand.network.asked.slice(from).filter((path) => path.startsWith('/connection/')))
      /* Around the whole list and back at its beginning. */
      await until(
        () => stand.network.asked.slice(from).filter((path) => path === '/connection/websocket').length > 1,
        'второй круг',
        20_000,
      )
      expect(tried()).toEqual(new Set(['/connection/websocket', '/connection/http_stream']))
      await tab.page.goto('about:blank')
    })

    test('a connection that hangs instead of breaking is found within the time of a ping, and nothing is lost', async () => {
      const tab = await open({ prepare: (page) => page.clock.install() })
      stand.network.isMute = true
      await stand.publish(tab.circle, { t: 'notice', d: { id: 1 } })
      const before = stand.network.connects.length
      await tab.page.clock.runFor(15_000)
      expect(await tab.phase()).toBe('live')
      stand.network.isMute = false
      await tab.page.clock.runFor(11_000)
      await until(() => stand.network.connects.length > before, 'новое подключение')
      await until(() => probe(tab.page, ({ applied }) => applied.length === 1), 'пропущенное')
    })

    test('a request for a pass that hangs is given up, and another is made', async () => {
      stand.network.isPassSilent = true
      const from = stand.network.asked.length
      const tab = await open({ isOn: false })
      await until(() => stand.network.asked.slice(from).includes('/api/realtime/token'), 'пропуск спрошен')
      stand.network.isPassSilent = false
      await until(async () => (await tab.phase()) === 'live', 'соединение', 20_000)
    })

    test('a network that answers everything with its own page: tried again until the server itself speaks', async () => {
      stand.network.isCaptive = true
      const from = stand.network.asked.length
      const tab = await open({ isOn: false })
      await until(() => stand.network.asked.slice(from).includes('/api/realtime/token'), 'пропуск спрошен')
      await Bun.sleep(500)
      expect(await tab.phase()).toBe('dialing')
      stand.network.isCaptive = false
      await until(async () => (await tab.phase()) === 'live', 'соединение', 20_000)
    })

    test('a handshake that hangs is given up for another way', async () => {
      const never = new Promise<void>(() => {})
      stand.network.hold = never
      const from = stand.network.asked.length
      const tab = await open({ isOn: false })
      await until(() => stand.network.asked.slice(from).includes('/connection/websocket'), 'рукопожатие')
      await until(() => stand.network.asked.slice(from).includes('/connection/http_stream'), 'другой путь', 30_000)
      await tab.turns('live')
    })

    test('two seconds each way: it connects, hears and is not taken for dead', async () => {
      stand.network.delayMs = 2000
      const before = stand.network.connects.length
      const tab = await open()
      await tab.show(false)
      await tab.show(true)
      await stand.publish(tab.circle, { t: 'notice', d: { id: 1 } })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 1), 'сообщение')
      await Bun.sleep(4000)
      expect(await tab.phase()).toBe('live')
      expect(stand.network.connects.length).toBe(before + 1)
    })

    test('no network and back: what was missed is there, and nothing else is read', async () => {
      const tab = await open()
      await tab.context.setOffline(true)
      await tab.turns('dialing')
      await stand.publish('group/team', { t: 'claims' })
      await tab.context.setOffline(false)
      await tab.turns('live')
      await Bun.sleep(1500)
      expect(names(await tab.reads()).filter((name) => name !== 'countries')).toEqual(['claims'])
    })

    test('the network is back after the page has stopped waiting for it: nothing is read twice', async () => {
      const tab = await open()
      /* Offline as played in WebKit lets sockets through. */
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      await tab.context.setOffline(true)
      stand.cut()
      await tab.turns('dialing')
      await stand.publish('group/team', { t: 'claims' })
      await Bun.sleep(3500)
      await tab.forget()
      stand.network.blocked.clear()
      await tab.context.setOffline(false)
      await tab.turns('live')
      await Bun.sleep(1500)
      const reads = names(await tab.reads()).filter((name) => name !== 'countries')
      expect(reads).toContain('claims')
      expect(reads).toEqual([...new Set(reads)])
    })

    test('the gate and Centrifugo are down: the person sees nothing of it', async () => {
      stand.network.passStatus = 503
      const tab = await open({ isOn: false })
      await tab.page.getByTestId('version').waitFor()
      await Bun.sleep(5000)
      expect(await tab.phase()).toBe('dialing')
      expect(await tab.page.locator('[role=alert], [data-slot=toast]').count()).toBe(0)
      expect(await tab.page.getByText(/не удалось|нет связи|недоступ/iu).count()).toBe(0)
      stand.network.passStatus = undefined
      await tab.emit('focus')
      await tab.turns('live')
    })
  })

  describe('the life of the page', () => {
    test.each([
      ['frozen', ['freeze'], ['resume']],
      ['put into the cache of the browser', ['pagehide'], ['pageshow']],
      ['both', ['pagehide', 'freeze'], ['resume', 'pageshow']],
    ])('%s: closed, then one new connection that brings what was missed', async (_name, leave, comeBack) => {
      const tab = await open()
      for (const event of leave) await tab.emit(event)
      await until(() => stand.links.size === 0, 'соединение закрыто')
      await stand.publish('group/team', { t: 'claims' })
      const before = stand.network.connects.length
      for (const event of comeBack) await tab.emit(event)
      await tab.turns('live')
      await until(async () => names(await tab.reads()).includes('claims'), 'пропущенное')
      await Bun.sleep(500)
      expect(stand.network.connects.slice(before)).toMatchObject([{ isRecovering: true }])
      expect(names(await tab.reads()).filter((name) => name !== 'countries')).toEqual(['claims'])
    })

    test('a laptop that has slept: the dead socket is not believed, and the screen is read once', async () => {
      const tab = await open({ prepare: (page) => page.clock.install() })
      stand.network.isMute = true
      await stand.publish('group/team', { t: 'claims' })
      const before = stand.network.connects.length
      /* Two minutes: within the life of the history. The clock goes on, no timer has fired yet. */
      await tab.page.clock.pauseAt((await tab.page.evaluate(() => Date.now())) + 1)
      await tab.page.clock.setSystemTime((await tab.page.evaluate(() => Date.now())) + 120_000)
      stand.network.isMute = false
      await tab.show(false)
      await tab.show(true)
      await tab.page.clock.runFor(2000)
      await tab.turns('live')
      await tab.page.clock.runFor(2000)
      expect(stand.network.connects.slice(before)).toMatchObject([{ isRecovering: true }])
      await until(async () => (await tab.reads()).length > 0, 'пропущенное')
      expect(names(await tab.reads()).filter((name) => name !== 'countries')).toEqual(['claims'])
    })
  })

  describe('who the person is and what he may', () => {
    /** The session asked for past the cookie that keeps it. */
    async function watched(options: Parameters<typeof open>[0] = {}) {
      let asked = 0
      const tab = await open({
        ...options,
        async prepare(page) {
          await options.prepare?.(page)
          page.on('request', (request) => {
            if (request.url().endsWith('get-session?disableCookieCache=true')) asked += 1
          })
        },
      })
      return {
        ...tab,
        asked: () => asked,
        grant: () => stand.set({ rights: { [tab.user]: ['view'] } }),
        /** The tab has his new rights. */
        knows: () => until(async () => (await probe(tab.page, ({ rights }) => rights()))?.join() === 'view', 'права'),
      }
    }

    test('an ordinary page asks no more than its queries: neither at the opening nor after a change nor a short break', async () => {
      const tab = await watched({ path: '/' })
      await stand.publish('group/team', { t: 'claims' })
      stand.cut()
      await tab.turns('dialing')
      await tab.turns('live')
      await Bun.sleep(500)
      expect(tab.asked()).toBe(0)
    })

    test('changed between the opening and the connection: the pass says so, and all that is live is read again', async () => {
      stand.network.passStatus = 503
      const tab = await watched({ isOn: false })
      await until(async () => (await tab.reads()).length >= 5, 'первые чтения')
      await tab.grant()
      await Bun.sleep(300)
      await tab.forget()
      stand.network.passStatus = undefined
      await tab.turns('live')
      await tab.knows()
      await until(async () => new Set(names(await tab.reads())).size === LIVE.length, 'всё живое')
      await Bun.sleep(1000)
      expect(tab.asked()).toBe(1)
    })

    test.each([
      [
        'his rights are others, his circles the same',
        (user: string) => stand.call('move', { user, join: [], leave: [] }),
      ],
      ['his connections are closed', (user: string) => stand.call('disconnect', { user })],
      ['something was lost', () => stand.publish('all', { t: '@resync' })],
    ])(
      '%s: the session is asked for once, and what is live is read with the new rights, its `every` too',
      async (_name, tell) => {
        const tab = await watched({ path: '/?seeded&rare' })
        await tab.grant()
        await tell(tab.user)
        await tab.knows()
        await until(async () => new Set(names(await tab.reads())).size === LIVE.length, 'всё живое')
        await Bun.sleep(1000)
        expect(tab.asked()).toBe(1)
      },
    )

    test('his connections are closed, and no two moments are the same one: the pass that begins an attempt belongs to it', async () => {
      const tab = await watched({
        path: '/?seeded&rare',
        prepare: (page) =>
          page.addInitScript(() => {
            const real = Date.now
            let more = 0
            Date.now = () => real() + (more += 0.001)
          }),
      })
      await tab.grant()
      await stand.call('disconnect', { user: tab.user })
      await tab.knows()
      /* A loss is asked about within three seconds. */
      await Bun.sleep(3500)
      expect(tab.asked()).toBe(1)
    })

    test('changed while the tab was away: the new pass says so, and the word of it from the history is not asked about again', async () => {
      const tab = await watched()
      await tab.emit('freeze')
      await until(() => stand.links.size === 0, 'соединение закрыто')
      await tab.grant()
      await stand.call('move', { user: tab.user, join: [], leave: [] })
      await tab.emit('resume')
      await tab.turns('live')
      await tab.knows()
      await Bun.sleep(1000)
      expect(tab.asked()).toBe(1)
    })

    describe('a pass that is answered before the session that has been asked for', () => {
      const passes = () => stand.network.asked.filter((path) => path === '/api/realtime/token').length

      test('says what that answer says too: not asked for again', async () => {
        const tab = await watched()
        await tab.grant()
        const { promise, resolve } = Promise.withResolvers<void>()
        stand.network.holdSession = promise
        const before = passes()
        await stand.call('disconnect', { user: tab.user })
        await until(() => tab.asked() === 1 && passes() > before, 'сеанс и пропуск спрошены')
        await tab.turns('live')
        await Bun.sleep(500)
        expect(tab.asked()).toBe(1)
        resolve()
        await tab.knows()
        await Bun.sleep(500)
        expect(tab.asked()).toBe(1)
      })

      test('has read newer rights than it: asked for once more', async () => {
        const tab = await watched()
        const { promise, resolve } = Promise.withResolvers<void>()
        stand.network.holdSession = promise
        await stand.call('move', { user: tab.user, join: [], leave: [] })
        await until(() => tab.asked() === 1, 'сеанс спрошен')
        await Bun.sleep(200)
        await tab.grant()
        const before = passes()
        await probe(tab.page, ({ revive }) => revive())
        stand.cut()
        await until(() => passes() > before, 'пропуск')
        await tab.turns('live')
        await Bun.sleep(300)
        expect(tab.asked()).toBe(1)
        stand.network.holdSession = undefined
        resolve()
        await tab.knows()
        expect(tab.asked()).toBe(2)
      })
    })

    test.each([401, 403])(
      'no pass for him, %d: who he is is asked for, and once more a moment later',
      async (status) => {
        stand.network.passStatus = status
        const tab = await watched({ isOn: false })
        await tab.turns('closed')
        await until(() => tab.asked() === 1, 'сеанс спрошен')
        await until(() => tab.asked() === 2, 'и ещё раз')
        await Bun.sleep(2500)
        expect(tab.asked()).toBe(2)
      },
    )

    test('no live messages here at all: nothing is asked for', async () => {
      stand.network.passStatus = 204
      const tab = await watched({ isOn: false })
      await tab.turns('closed')
      await Bun.sleep(500)
      expect(tab.asked()).toBe(0)
    })

    test('nothing in it has changed: nothing is read for it', async () => {
      const tab = await watched()
      const reads = await readsAfter(tab, () => stand.call('move', { user: tab.user, join: [], leave: [] }))
      expect([tab.asked(), reads]).toEqual([1, []])
    })

    describe('changed while the tab connects', () => {
      const change = {
        end: (user: string) => stand.call('disconnect', { user }),
        move: (user: string) => stand.call('move', { user, join: [`group/new-${user}`], leave: [`group/old-${user}`] }),
      }
      /** A person with a circle of his own, which the change takes away. */
      async function person() {
        const user = `race-${crypto.randomUUID().slice(0, 8)}`
        await stand.set({ circles: { [user]: [`old-${user}`] }, delays: {} })
        const { promise, resolve } = Promise.withResolvers<void>()
        const from = stand.network.asked.length
        const asked = (path: string): number => stand.network.asked.slice(from).filter((one) => one === path).length
        return {
          user,
          holdSockets: () => {
            stand.network.hold = promise
          },
          letGo: () => {
            resolve()
            stand.network.hold = undefined
          },
          passes: () => asked('/api/realtime/token'),
          sockets: () => asked('/connection/websocket'),
          commit: () => stand.set({ circles: { [user]: [`new-${user}`] }, rights: { [user]: ['view'] } }),
          isMoved: () =>
            until(async () => {
              const { counts } = await stand.call('listeners', {
                circles: [`group/old-${user}`, `group/new-${user}`, `user/${user}`],
              })
              return counts.join() === '0,1,1'
            }, 'только новый круг'),
        }
      }

      test.each(['end', 'move'] as const)('%s after its pass was given and before it has joined', async (how) => {
        const own = await person()
        own.holdSockets()
        const tab = await watched({ user: own.user, isOn: false })
        await until(() => own.sockets() === 1, 'пропуск есть, соединения нет')
        await own.commit()
        await change[how](own.user)
        await tab.forget()
        own.letGo()
        await tab.knows()
        await own.isMoved()
        await until(async () => new Set(names(await tab.reads())).size === LIVE.length, 'всё живое')
        await Bun.sleep(1000)
        expect([tab.asked(), own.passes(), await tab.phase()]).toEqual([1, 2, 'live'])
      })

      test.each(['end', 'move'] as const)(
        '%s after its rights were read and before the pass was given',
        async (how) => {
          const own = await person()
          await stand.set({ delays: { circles: 1000 } })
          const tab = await watched({ user: own.user, isOn: false })
          await until(() => own.passes() === 1, 'пропуск спрошен')
          await Bun.sleep(300)
          await own.commit()
          await change[how](own.user)
          await stand.set({ delays: {} })
          await tab.knows()
          await own.isMoved()
          await Bun.sleep(1000)
          /* The server has seen it by itself. */
          expect([tab.asked(), own.passes()]).toEqual([1, 1])
        },
      )

      test('and once more while it comes back from the first time', async () => {
        const own = await person()
        const tab = await watched({ user: own.user })
        /* The connection is not young any more: it is the server that closes it, and the tab forgets its positions. */
        await Bun.sleep(500)
        own.holdSockets()
        const from = own.sockets()
        await change.end(own.user)
        await until(() => own.sockets() > from, 'новый пропуск есть, соединения нет')
        await own.commit()
        await change.end(own.user)
        own.letGo()
        await tab.knows()
        await own.isMoved()
      })

      test('a word he hears before the server has taken him out of his circles', async () => {
        const own = await person()
        own.holdSockets()
        const tab = await watched({ user: own.user, isOn: false })
        await until(() => own.sockets() === 1, 'пропуск есть, соединения нет')
        await own.commit()
        own.letGo()
        await until(async () => (await tab.phase()) === 'live', 'соединение')
        await stand.publish(tab.circle, { t: '@pass' })
        await tab.knows()
        await own.isMoved()
      })

      test('another message to the person costs a pass, and no question about the session', async () => {
        const own = await person()
        own.holdSockets()
        const tab = await watched({ user: own.user, isOn: false })
        await until(() => own.sockets() === 1, 'пропуск есть, соединения нет')
        await stand.publish(tab.circle, { t: 'unheard-of' })
        own.letGo()
        await until(() => own.passes() === 2, 'второй пропуск')
        await tab.turns('live')
        await Bun.sleep(1000)
        expect([tab.asked(), own.passes(), own.sockets()]).toEqual([0, 2, 2])
      })

      test('nothing has happened: one pass and one connection', async () => {
        const own = await person()
        const tab = await watched({ user: own.user, path: '/' })
        await Bun.sleep(1000)
        expect([tab.asked(), own.passes(), own.sockets()]).toEqual([0, 1, 1])
      })
    })

    test('a break whose history is lost, with the pass of before', async () => {
      const tab = await watched()
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      stand.cut()
      await tab.turns('dialing')
      await tab.grant()
      /* The history of a circle has a hundred. */
      const messages = Array.from({ length: 60 }, () => ({ to: [tab.circle], frame: { t: 'unheard-of' } }))
      await stand.call('publish', { messages })
      await stand.call('publish', { messages })
      stand.network.blocked.clear()
      await until(async () => (await tab.phase()) === 'live', 'соединение', 40_000)
      await tab.knows()
      expect(tab.asked()).toBe(1)
    })
  })

  describe('is the screen up to date', () => {
    const states = (tab: Awaited<ReturnType<typeof open>>) => probe(tab.page, ({ states: all }) => all)

    test("a short break is nobody's business, a long one is told of with its time", async () => {
      const tab = await open()
      stand.cut()
      await tab.turns('dialing')
      await tab.turns('live')
      expect(await states(tab)).toEqual(['off', 'live'])

      const cutAt = Date.now()
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      stand.cut()
      await until(async () => (await states(tab)).at(-1) === 'behind', 'экран отстал')
      const since = await probe(tab.page, ({ state }) => state().since)
      expect(Math.abs(cutAt - since!)).toBeLessThan(3000)
      expect(Date.now() - cutAt).toBeGreaterThan(2500)
      stand.network.blocked.clear()
      await until(async () => (await states(tab)).at(-1) === 'live', 'экран догнал', 20_000)
    })

    test('connected is not yet up to date: what was lost has to be read first', async () => {
      const tab = await open()
      await stand.set({ delays: { claims: 5000 } })
      await stand.publish('all', { t: '@resync' })
      await until(async () => (await states(tab)).at(-1) === 'behind', 'экран отстал')
      expect(await tab.phase()).toBe('live')
      await until(async () => (await states(tab)).at(-1) === 'live', 'экран догнал')
      expect(names(await tab.reads())).toEqual(LIVE.toSorted())
    })
  })

  describe('what a tab tells of itself', () => {
    /** The tabs get new passes, and with each question comes a report; all of them together. */
    async function reports(...tabs: Awaited<ReturnType<typeof open>>[]): Promise<Map<string, number[]>> {
      await Promise.all(tabs.map((tab) => probe(tab.page, ({ revive }) => revive())))
      const from = stand.network.reports.length
      stand.cut()
      await until(() => stand.network.reports.length === from + tabs.length, 'отчёты')
      await Promise.all(tabs.map((tab) => tab.turns('live')))
      const all = new Map<string, number[]>()
      for (const [key, values] of stand.network.reports.slice(from).flatMap(sumsOf)) {
        const sum = all.get(key) ?? []
        all.set(
          key,
          Array.from({ length: Math.max(sum.length, values.length) }, (_, at) => (sum[at] ?? 0) + (values[at] ?? 0)),
        )
      }
      return all
    }

    test('how old a change was when it was heard and when it was on the screen, though the clock is seven minutes ahead', async () => {
      /* A gate that has just started stamps the very first message. */
      await stand.kit.gateProcess.kill()
      await stand.kit.gateProcess.start()
      const tab = await open({
        prepare: (page) =>
          page.addInitScript(() => {
            const { now } = Date
            Date.now = () => now() + 7 * 60_000
          }),
      })
      await Bun.sleep(1000)
      await reports(tab)
      await Bun.sleep(1000)
      await stand.set({ delays: { claims: 400 } })
      stand.network.delayMs = 300
      await stand.publish('group/team', { t: 'claims' }, 2000)
      await Bun.sleep(2000)
      stand.network.delayMs = 0
      const said = await reports(tab)
      const [heard = 0, ...heardIn] = said.get('fresh heard') ?? []
      const [shown = 0, ...shownIn] = said.get('fresh screen') ?? []
      expect([heardIn, shownIn].map((counts) => counts.reduce((sum, each) => sum + each, 0))).toEqual([1, 1])
      expect(heard).toBeWithin(2.25, 2.6)
      /* 30 ms of merging and 400 of the read. */
      expect(shown - heard).toBeWithin(0.42, 0.9)
      expect(said.get('tab_old_seconds')![0]).toBeWithin(0.42, 0.9)
    })

    test('what came of its messages, and why it had to connect anew', async () => {
      const tab = await open()
      await reports(tab)
      await Bun.sleep(1000)
      const twice = { to: [tab.circle], frame: { t: 'claims' } }
      await stand.call('publish', { messages: [twice, twice] })
      await stand.publish(tab.circle, { t: 'unheard-of' })
      await stand.publish(tab.circle, { t: 'notice', d: { id: 1 } })
      await stand.publish(tab.circle, { t: '@resync' })
      await Bun.sleep(1000)
      /* The return asks for a pass of its own, and tells with it. */
      const from = stand.network.reports.length
      await tab.emit('freeze')
      await tab.emit('resume')
      await tab.turns('live')
      await reports(tab)
      const said = stand.network.reports.slice(from).flatMap(sumsOf)
      expect(Object.fromEntries(said.filter(([key]) => /^(?:marks|connects|losses)/u.test(key)))).toEqual({
        'marks read': [1],
        'marks merged': [1],
        'marks idle': [1],
        'marks applied': [1],
        'losses told': [1],
        'connects network websocket': [1],
        'connects return websocket': [1],
      })
    })

    test('what was missed in a break is not counted as a message that was slow', async () => {
      await stand.kit.gateProcess.kill()
      await stand.kit.gateProcess.start()
      const [tab, neighbour] = [await open(), await open()]
      await reports(tab, neighbour)
      await tab.emit('freeze')
      await until(() => stand.links.size === 1, 'одна уснула')
      await stand.publish('group/team', { t: 'claims' })
      await Bun.sleep(1500)
      await tab.emit('resume')
      await tab.turns('live')
      await until(async () => names(await tab.reads()).includes('claims'), 'пропущенное')
      /* That of the neighbour, who has heard it at once. */
      const [seconds = 0, ...counts] = (await reports(tab, neighbour)).get('fresh heard') ?? []
      expect(counts.reduce((sum, each) => sum + each, 0)).toBe(1)
      expect(seconds).toBeLessThan(0.5)
    })

    test('how long it was behind', async () => {
      const tab = await open()
      await reports(tab)
      stand.network.passStatus = 503
      stand.network.blocked = new Set(['websocket', 'http_stream'])
      stand.cut()
      await until(async () => (await probe(tab.page, ({ state }) => state().is)) === 'behind', 'отстала')
      stand.network.blocked = new Set()
      stand.network.passStatus = undefined
      await until(async () => (await probe(tab.page, ({ state }) => state().is)) === 'live', 'снова жива', 40_000)
      const [seconds = 0, ...counts] = (await reports(tab)).get('behind') ?? []
      expect(seconds).toBeWithin(3, 40)
      expect(counts.reduce((sum, each) => sum + each, 0)).toBe(1)
    })

    test('for how long it was open, visible or not, and the neighbour that has no connection', async () => {
      const first = await open()
      const neighbours = await Promise.all(
        [1, 2].map(async () => {
          const page = await first.context.newPage()
          await page.goto(`${stand.origin}/`)
          await page.waitForFunction(() => Reflect.get(window, 'probe')?.phase() === 'live')
          return page
        }),
      )
      const [awake, asleep] = neighbours
      await asleep!.evaluate(() => document.dispatchEvent(new Event('freeze')))
      await until(() => stand.links.size === 2, 'один уснул')
      /* The first question finds out who is there, the second tells. */
      const ask = async () => {
        const from = stand.network.reports.length
        for (const page of [first.page, awake!]) await probe(page, ({ revive }) => revive())
        stand.cut()
        await until(() => stand.network.reports.length === from + 2, 'два отчёта')
        await until(() => stand.links.size === 2, 'оба на связи')
        return stand.network.reports.slice(from).flatMap(sumsOf)
      }
      const startedAt = performance.now()
      await ask()
      await Bun.sleep(1500)
      await first.show(false)
      await Bun.sleep(1500)
      const said = await ask()
      const lived = (performance.now() - startedAt) / 1000
      const sum = (state: string): number =>
        said.filter(([key]) => key === `tab_seconds ${state}`).reduce((all, [, [value = 0]]) => all + value, 0)
      expect(sum('visible') + sum('hidden')).toBeWithin(5.5, 2 * lived + 0.2)
      expect(sum('hidden')).toBeWithin(1.2, lived - 1.4)
      /* One tab for all this time, though two have counted it. */
      expect(sum('asleep')).toBeWithin(2.8, lived + 0.1)

      /* Awake again, it does not count the same time once more. */
      expect(lived).toBeGreaterThan(5)
      await asleep!.evaluate(() => document.dispatchEvent(new Event('resume')))
      await until(() => stand.links.size === 3, 'проснулась')
      const from = stand.network.reports.length
      await probe(asleep!, ({ revive }) => revive())
      stand.cut()
      await until(() => stand.network.reports.length > from, 'отчёт проснувшейся')
      expect(new Map(sumsOf(stand.network.reports[from]!)).get('tab_seconds visible')![0]).toBeLessThan(4)
    })

    test('a tab that is closed leaves its sums to the next one', async () => {
      const tab = await open()
      await reports(tab)
      await stand.publish(tab.circle, { t: 'unheard-of' })
      await Bun.sleep(500)
      const from = stand.network.reports.length
      await tab.page.goto(`${stand.origin}/plain`)
      await tab.page.goto(`${stand.origin}/`)
      await until(() => stand.network.reports.length > from, 'отчёт нового окна')
      const said = new Map(stand.network.reports.slice(from).flatMap(sumsOf))
      expect(said.get('marks idle')).toEqual([1])
      expect(said.get('tab_seconds visible')![0]).toBeGreaterThan(0.4)
      expect(await tab.page.evaluate(() => localStorage.getItem('nuxt-stack:realtime-report'))).toBeNull()
    })

    test('a server that gives no pass gets the same again with the next question', async () => {
      const tab = await open()
      await reports(tab)
      await stand.publish(tab.circle, { t: 'unheard-of' })
      await Bun.sleep(300)
      stand.network.passStatus = 503
      const from = stand.network.reports.length
      await probe(tab.page, ({ revive }) => revive())
      stand.cut()
      await until(() => stand.network.reports.length > from + 1, 'два вопроса')
      stand.network.passStatus = undefined
      await tab.turns('live')
      const idle = stand.network.reports.slice(from).map((text) => new Map(sumsOf(text)).get('marks idle')?.[0])
      expect(new Set(idle)).toEqual(new Set([1]))
    })
  })

  describe('before the machinery is there', () => {
    let file: string
    beforeAll(async () => {
      file = await stand.machinery()
    })
    /** Its file waits for `come`, or is not there. */
    async function slowed(options: Parameters<typeof open>[0] = {}) {
      const came = Promise.withResolvers<boolean>()
      let asked = 0
      const tab = await open({
        isOn: false,
        ...options,
        async prepare(page) {
          await page.route(`**/${file}`, async (route) => {
            asked += 1
            if (await came.promise) await route.continue()
            else await route.fulfill({ status: 404, body: '' })
          })
        },
      })
      return { ...tab, come: came.resolve, asked: () => asked }
    }
    const write = (tab: { page: Page }) => probe(tab.page, ({ mutate }) => mutate(20))
    const opened = async (tab: Awaited<ReturnType<typeof slowed>>) => {
      await until(async () => (await tab.reads()).length === 5, 'первые чтения')
      /* Vite asks for it with a `modulepreload` too. */
      await until(() => tab.asked() > 0, 'файл спрошен')
    }

    test('a write of the person is read at once, and the opening costs no other read', async () => {
      const tab = await slowed()
      await opened(tab)
      expect(names(await readsAfter(tab, () => write(tab), 500))).toEqual(LIVE.toSorted())
      await tab.forget()
      tab.come(true)
      await tab.turns('live')
      await Bun.sleep(500)
      expect(await tab.reads()).toEqual([])
      expect(await readsAfter(tab, () => write(tab), 500)).toEqual([])
      expect(tab.problems).toEqual([])
    })

    test('a write while the first reads are under way: they are made anew', async () => {
      await stand.set({ delays: { claims: 700 } })
      const tab = await slowed()
      await until(async () => (await tab.reads()).length === 5, 'первые чтения')
      await write(tab)
      await until(async () => names(await tab.reads()).filter((name) => name === 'claims').length === 2, 'заново')
      tab.come(true)
      await tab.turns('live')
    })

    test('a write that leaves in the task of a read carries nothing of it', async () => {
      const tab = await slowed()
      await opened(tab)
      const sent: Record<string, string | undefined> = {}
      tab.page.on('request', (request) => {
        const own = /\/api\/(?:rows|stand)$/u.test(request.url())
        if (own) sent[request.method()] = request.headers()['x-realtime-state']
      })
      await probe(tab.page, ({ queries }) => {
        const queryFn = async (): Promise<unknown> => (await fetch('/api/rows')).json()
        void queries.prefetchQuery({ queryKey: ['early'], queryFn, meta: { live: ['claims'] } })
        void fetch('/api/stand', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
      })
      await until(() => 'GET' in sent && 'POST' in sent, 'чтение и запись')
      expect(sent).toEqual({ GET: 'none', POST: undefined })
      tab.come(true)
    })

    test('a read under way when it comes: the next one brings only what has changed', async () => {
      await stand.set({
        rows: Array.from({ length: 20 }, (_, id) => ({ id, title: `row ${String(id)}`, note: 'x'.repeat(50) })),
      })
      const tab = await slowed()
      await opened(tab)
      const release = Promise.withResolvers<void>()
      const states: (string | undefined)[] = []
      await tab.page.route('**/api/rows', async (route) => {
        states.push(route.request().headers()['x-realtime-state'])
        if (states.length === 1) await release.promise
        await route.continue()
      })
      await probe(tab.page, ({ queries }) => {
        const queryFn = async (): Promise<unknown> => (await fetch('/api/rows')).json()
        void queries.prefetchQuery({ queryKey: ['late'], queryFn, meta: { live: ['claims'] } })
      })
      await until(() => states.length === 1, 'чтение ушло')
      tab.come(true)
      await tab.turns('live')
      release.resolve()
      const isRead = () => probe(tab.page, ({ queries }) => queries.getQueryData(['late']) !== undefined)
      await until(isRead, 'ответ')
      await probe(tab.page, ({ queries }) => queries.refetchQueries({ queryKey: ['late'], type: 'all' }))
      expect(states[0]).toBe('none')
      expect(states[1]).toMatch(/^(?!none$)\w+$/u)
    })

    test('his rights have changed: all that is live is read again', async () => {
      const tab = await slowed()
      await opened(tab)
      await stand.set({ rights: { [tab.user]: ['view'] } })
      const reads = await readsAfter(tab, () => probe(tab.page, ({ readSession }) => readSession()), 500)
      expect(names(reads)).toEqual(LIVE.toSorted())
      tab.come(true)
    })

    test('a record opened and left before it came is read again when it is shown again', async () => {
      const tab = await slowed({ path: '/item/17?seeded' })
      await until(async () => (await tab.reads()).length === 1, 'запись прочитана')
      await tab.page.getByText('Назад').click()
      await tab.page.getByTestId('version').waitFor()
      tab.come(true)
      await tab.turns('live')
      expect(await probe(tab.page, ({ queries }) => queries.getQueryState(['claim', '17'])?.isInvalidated)).toBe(true)
    })

    test('signing out while it is on its way: nothing is started, and the next person has a connection', async () => {
      const tab = await slowed()
      await opened(tab)
      const from = stand.network.asked.length
      await tab.context.clearCookies()
      await probe(tab.page, ({ readSession }) => readSession())
      tab.come(true)
      await Bun.sleep(500)
      expect(stand.network.asked.slice(from)).not.toContain('/api/realtime/token')
      expect(await tab.phase()).toBeUndefined()
      expect(await probe(tab.page, ({ state }) => state())).toEqual({ is: 'off' })

      await tab.context.addCookies([{ name: 'user', value: `later-${engine}`, url: stand.origin }])
      await probe(tab.page, ({ readSession }) => readSession())
      await tab.turns('live')
    })

    test('it does not come: the page stays, works by its own rules, and has it later', async () => {
      const tab = await slowed()
      await opened(tab)
      let documents = 0
      tab.page.on('request', (request) => {
        if (request.isNavigationRequest()) documents += 1
      })
      expect(await probe(tab.page, ({ state }) => state())).toEqual({ is: 'off', isStarting: true })
      tab.come(false)
      await until(async () => (await probe(tab.page, ({ state }) => state().isStarting)) !== true, 'не начинается')
      expect(names(await readsAfter(tab, () => write(tab), 500))).toEqual(LIVE.toSorted())
      /* The guard asks four times whether the file is gone, and then would reload the tab. */
      await Bun.sleep(2500)
      expect(documents).toBe(0)
      await tab.page.unroute(`**/${file}`)
      await until(async () => (await tab.phase()) === 'live', 'соединение', 40_000)
    })

    test('«not yet» is told from «not here», and ends with the first connection or a refusal', async () => {
      const starts = (tab: { page: Page }) => probe(tab.page, (own) => own.starts)
      const live = await open()
      expect(await starts(live)).toEqual([true, false])
      stand.network.passStatus = 204
      const refused = await open({ isOn: false })
      await refused.turns('closed')
      expect(await starts(refused)).toEqual([true, false])
      expect(await probe(refused.page, ({ states }) => states)).toEqual(['off'])
      stand.network.passStatus = undefined
      const guest = await open({ user: null, isOn: false })
      await until(async () => (await starts(guest)).length === 2, 'гость')
    })
  })

  describe('a page that cannot read', () => {
    test('a read after a change hangs: the person is told that the screen is old, though the connection is on', async () => {
      const tab = await open()
      await stand.set({ delays: { claims: 6000 } })
      await stand.publish(tab.circle, { t: 'claims' })
      await until(async () => (await probe(tab.page, ({ state }) => state().is)) === 'behind', 'экран отстал')
      expect(await tab.phase()).toBe('live')
      await until(async () => (await probe(tab.page, ({ state }) => state().is)) === 'live', 'экран догнал')
    })

    test('has no connection before its first answer', async () => {
      stand.network.areReadsDown = true
      const tab = await open({ isOn: false })
      await Bun.sleep(1500)
      expect(await tab.phase()).toBeUndefined()
      expect(stand.links.size).toBe(0)
      stand.network.areReadsDown = false
      await tab.show(false)
      await tab.show(true)
      await tab.turns('live')
    })

    test('does not say that it is up to date, however well the connection pings', async () => {
      const tab = await open()
      stand.network.areReadsDown = true
      await stand.publish(tab.circle, { t: 'claims' })
      await until(async () => (await probe(tab.page, ({ state }) => state().is)) === 'behind', 'экран отстал')
      expect(await tab.phase()).toBe('live')
      stand.network.areReadsDown = false
      await tab.show(false)
      await tab.show(true)
      await until(async () => (await probe(tab.page, ({ state }) => state().is)) === 'live', 'экран догнал')
    })
  })

  describe('an open record', () => {
    test('its circle is joined while it is open; left, its data are old at once', async () => {
      const tab = await open()
      await tab.page.getByText('Заявка', { exact: true }).click()
      await until(async () => names(await tab.reads()).filter((name) => name === 'claim-17').length === 2, 'до и после')
      expect(
        names(await readsAfter(tab, () => stand.publish('item/claims/17', { t: 'claims', d: { ids: ['17'] } }))),
      ).toEqual(['claim-17'])
      stand.cut()
      await tab.turns('dialing')
      await tab.forget()
      await tab.turns('live')
      await until(async () => names(await tab.reads()).join() === 'claim-17', 'после разрыва')

      await tab.page.getByText('Назад').click()
      await tab.page.getByTestId('version').waitFor()
      expect(await probe(tab.page, ({ queries }) => queries.getQueryState(['claim', '17'])?.isInvalidated)).toBe(true)
      const reads = await readsAfter(tab, () => stand.publish('item/claims/17', { t: 'claims', d: { ids: ['17'] } }))
      expect(names(reads).filter((name) => name !== 'countries')).toEqual([])
      await tab.forget()
      await tab.page.getByText('Заявка', { exact: true }).click()
      await until(async () => names(await tab.reads()).includes('claim-17'), 'открыта снова')
    })

    test('taken from the person while it is open: read again, and nothing more is heard of it', async () => {
      const tab = await open({ path: '/item/17?seeded', isOn: false })
      await tab.turns('live')
      await until(async () => names(await tab.reads()).filter((name) => name === 'claim-17').length === 2, 'до и после')
      const reads = await readsAfter(tab, () =>
        stand.call('move', { user: tab.user, join: [], leave: ['item/claims/17'] }),
      )
      expect(names(reads)).toEqual(['claim-17'])
      expect(await readsAfter(tab, () => stand.publish('item/claims/17', { t: 'claims', d: { ids: ['17'] } }))).toEqual(
        [],
      )
    })

    test('the gate does not give its pass: nobody is told, and it is asked for again', async () => {
      stand.network.itemStatus = 503
      const from = stand.network.asked.length
      const tab = await open({ path: '/item/17?seeded', isOn: false })
      await tab.turns('live')
      await until(() => stand.network.asked.slice(from).includes('/api/realtime/item'), 'пропуск к записи спрошен')
      await Bun.sleep(1000)
      expect(await probe(tab.page, ({ notices }) => notices)).toEqual([])
      stand.network.itemStatus = undefined
      await until(
        async () => {
          await stand.publish('item/claims/17', { t: 'notice', d: { id: 5 } })
          return probe(tab.page, ({ applied }) => applied.includes(5))
        },
        'круг записи слышен',
        20_000,
      )
    })

    test('one the person may not see: silence, and everything else goes on', async () => {
      const from = stand.network.asked.length
      const asked = (): number => stand.network.asked.slice(from).filter((path) => path === '/api/realtime/item').length
      const tab = await open({ path: '/item/13?seeded', isOn: false })
      await tab.turns('live')
      await until(() => asked() > 0, 'пропуск к записи спрошен')
      await Bun.sleep(2000)
      expect(asked()).toBe(1)
      expect(await tab.phase()).toBe('live')
    })
  })

  if (engine === 'chromium') {
    test('left for another page and «Назад»: the page from the cache of the browser is live again', async () => {
      /* Playwright turns that cache off, and the headless shell has none. */
      const own = await chromium.launch({
        channel: 'chromium',
        ignoreDefaultArgs: ['--disable-back-forward-cache'],
      })
      stand.network.isKept = true
      const tab = await stand.openTab(own, { path: '/?seeded' })
      stand.network.isKept = false
      await stand.publish(`user/${tab.user}`, { t: 'notice', d: { id: 1 } })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 1), 'первое')
      await tab.page.goto(`${stand.origin}/plain`)
      await until(() => stand.links.size === 0, 'соединение закрыто')
      await stand.publish(`user/${tab.user}`, { t: 'notice', d: { id: 2 } })
      await tab.page.goBack({ waitUntil: 'commit' })
      await until(() => probe(tab.page, ({ applied }) => applied.length === 2), 'пропущенное')
      /* Not loaded anew: the first one is still there. */
      expect(await probe(tab.page, ({ applied }) => applied)).toEqual([1, 2])
      await own.close()
    })

    test('a page drawn ahead of a click connects when it is shown', async () => {
      const tab = await open({
        isOn: false,
        prepare: (page) =>
          page.addInitScript(() => {
            Object.defineProperty(document, 'prerendering', { configurable: true, value: true })
          }),
      })
      await tab.page.getByTestId('version').waitFor()
      await Bun.sleep(1000)
      expect(stand.links.size).toBe(0)
      await tab.page.evaluate(() => {
        Reflect.deleteProperty(document, 'prerendering')
        document.dispatchEvent(new Event('prerenderingchange'))
      })
      await tab.turns('live')
    })

    /** The tab is idle when the test says so. */
    const heldIdle = (page: Page) =>
      page.addInitScript(() => {
        const waiting: (() => void)[] = []
        Object.assign(window, {
          requestIdleCallback: (work: () => void) => waiting.push(work),
          rest: () => {
            for (const work of waiting.splice(0)) work()
          },
        })
      })

    test('the SDK takes nothing from the first screen: it comes when the page has its answers and the tab is idle', async () => {
      const from = stand.network.asked.length
      await stand.set({ delays: { claims: 1000 } })
      const tab = await open({ isEager: false, isOn: false, prepare: heldIdle })
      const rest = () => tab.page.evaluate(() => (Reflect.get(window, 'rest') as () => void)())
      await until(async () => names(await tab.reads()).includes('shifts'), 'первые чтения')
      await Bun.sleep(300)
      await rest()
      await Bun.sleep(200)
      /* Idle, and one of the answers is not here yet. */
      await tab.page.getByTestId('version').filter({ hasText: /\d/u }).waitFor()
      await Bun.sleep(300)
      expect(stand.network.asked.slice(from)).not.toContain('/api/realtime/token')
      await rest()
      await tab.turns('live')
    })

    test('a read that drags on keeps the connection no longer than the first screen', async () => {
      await stand.set({ delays: { claims: 9000 } })
      const from = performance.now()
      const tab = await open({ isEager: false, isOn: false })
      await tab.turns('live')
      expect(performance.now() - from).toBeWithin(3000, 7000)
    })

    test('a change right after the opening is on the screen in a moment, and the opening costs what it did', async () => {
      const tab = await open({ isEager: false, isOn: false, path: '/' })
      await tab.page.getByTestId('version').filter({ hasText: /\d/u }).waitFor()
      const { reads } = await stand.set()
      const startedAt = performance.now()
      await stand.publish('group/team', { t: 'claims' })
      await tab.page.waitForFunction(
        (version) => Number(document.querySelector('[data-testid=version]')?.textContent) > version,
        reads.length,
      )
      expect(performance.now() - startedAt).toBeLessThan(2000)
      await Bun.sleep(4000)
      /* Once more after the connection, and `claims` for the change if it was heard. */
      const all = names(await tab.reads())
      expect(all.filter((name) => name !== 'claims')).toEqual([
        'countries',
        ...['notices', 'shifts', 'user'].flatMap((name) => [name, name]),
      ])
      expect(all.filter((name) => name === 'claims').length).toBeWithin(2, 4)
    })
  }
})
