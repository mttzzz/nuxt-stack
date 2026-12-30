import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import type { Streamed, StreamOptions } from '../../src/realtime/index.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { type Stand, startStand, until } from './client-stand.ts'
import { openWindow } from './client-windows.ts'
import { REDIS } from './gate-helpers.ts'

/* The answer of a model in a portal's production build: written by `realtime.stream`, followed by `joinStream`, over two nodes. What the page
   does with it is what a portal does (`follow` in the plugin of the fixture): shows its snapshot and goes on from there. */

setDefaultTimeout(60_000)

interface Turn {
  shown: number
  frames: number
  events: string[]
}

let stand: Stand
beforeAll(async () => {
  stand = await startStand({ redis: REDIS })
}, 180_000)
afterAll(() => stand?.stop())

async function write(id: string, n: number, options: StreamOptions = {}): Promise<Streamed> {
  const response = await fetch(`${stand.origin}/api/turn/${id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: { n }, options }),
  })
  return await response.json()
}
const from = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, at) => first + at)

test('three thousand frames: the network goes twice, the tab is out of sight for over a minute, both nodes die; a second tab joins in the middle', async () => {
  const browser = await chromium.launch({ channel: 'chromium' })
  const windows = await openWindow(browser, { origin: stand.origin, user: 'reader' })
  type Tab = Awaited<ReturnType<typeof windows.open>>
  const turn = (tab: Tab) => tab.evaluate<Turn>('window.probe.turns.long')
  const phases = async (tab: Tab) =>
    (await tab.evaluate<{ phase: string }[]>('window.probe?.steps() ?? []')).map(({ phase }) => phase)
  const open = async (): Promise<Tab> => {
    const tab = await windows.open(`${stand.origin}/?seeded`)
    await until(async () => (await phases(tab)).at(-1) === 'live', 'the tab is connected')
    await tab.evaluate(`window.probe.follow('long')`)
    return tab
  }
  /** Everything is silent, and then the sockets are gone. */
  async function loseNetwork(): Promise<void> {
    stand.network.isMute = true
    await Bun.sleep(2000)
    stand.cut()
    stand.network.isMute = false
  }

  const first = await open()
  let second: Tab | undefined
  let hiddenAt = 0
  let hiddenMs = 0
  const beside: Promise<unknown>[] = []
  const happens: Record<number, () => Promise<unknown>> = {
    150: loseNetwork,
    300: async () => {
      hiddenAt = Date.now()
      second = await open()
    },
    1200: async () => {
      await stand.kit.nodes[0]!.kill()
      await Bun.sleep(1000)
      await stand.kit.nodes[0]!.start()
    },
    1800: async () => {
      await stand.kit.nodes[1]!.kill()
      await Bun.sleep(1000)
      await stand.kit.nodes[1]!.start()
    },
    2700: async () => {
      hiddenMs = Date.now() - hiddenAt
      await first.show()
      await loseNetwork()
    },
  }
  let lost = 0
  for (const n of from(1, 3000)) {
    const work = happens[n]?.()
    if (work) beside.push(work)
    for (;;) {
      const told = await write('long', n, { key: String(n), seq: n })
      if (told.is === 'written') {
        expect(told.position.offset).toBe(n)
        break
      }
      lost += 1
      await Bun.sleep(50)
    }
    /* The 2,400 frames it is hidden for have to outlast the minute after which a tab is parked, on a quick machine too. */
    await Bun.sleep(27)
  }
  await Promise.all(beside)
  for (const tab of [first, second!]) await until(async () => (await turn(tab)).shown === 3000, 'the whole answer')
  const [one, other] = [await turn(first), await turn(second!)]
  console.log(`hidden for ${String(Math.round(hiddenMs / 1000))} s, said again ${String(lost)}`, one, other)
  expect(one.frames).toBe(3000)
  expect(new Set(one.events)).toEqual(new Set(['snapshot empty', 'joined']))
  expect(one.events.length).toBeGreaterThan(3)
  expect(await phases(first)).not.toContain('parked')
  /* The snapshot was of the 300th or a little later, and nothing between it and the stream is missing or comes twice. */
  expect(other.frames).toBeWithin(2400, 2701)
  expect(new Set(other.events)).toEqual(new Set(['snapshot of a part', 'joined']))
  expect(hiddenMs).toBeGreaterThan(62_000)
  await browser.close()
}, 300_000)

test('out of sight with a stream: the tab does not take the place, a notice rings once, and it is parked when it has left', async () => {
  const browser = await chromium.launch({ channel: 'chromium' })
  const windows = await openWindow(browser, { origin: stand.origin, user: 'listener' })
  const tabs = [await windows.open(`${stand.origin}/?seeded`), await windows.open(`${stand.origin}/?seeded`)] as const
  const phase = (tab: (typeof tabs)[number]) => tab.evaluate<string>('window.probe?.phase()')
  for (const tab of tabs) await until(async () => (await phase(tab)) === 'live', 'connected')
  await tabs[0].evaluate(`window.probe.follow('held')`)
  await Bun.sleep(62_000)
  expect(await Promise.all(tabs.map(phase))).toEqual(['live', 'live'])
  await stand.publish('user/listener', { t: 'notice', d: { id: 1 } })
  const all = async (what: 'applied' | 'rang') =>
    (await Promise.all(tabs.map((tab) => tab.evaluate<number[]>(`window.probe.${what}`)))).flat()
  await until(async () => (await all('applied')).length === 2, 'both have heard')
  await Bun.sleep(1500)
  expect(await all('rang')).toEqual([1])
  await tabs[0].evaluate(`window.probe.turns.held.leave()`)
  await until(async () => (await phase(tabs[0])) === 'parked', 'parked')
  expect(await phase(tabs[1])).toBe('live')
  await browser.close()
}, 120_000)

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  const contexts: BrowserContext[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()))
  })
  async function open(user?: string) {
    const tab = await stand.openTab(browser, { path: '/?seeded', ...(user !== undefined && { user }) })
    contexts.push(tab.context)
    return tab.page
  }
  const follow = (page: Page, id: string, isWhole = false) =>
    page.evaluate(`window.probe.follow('${id}', ${String(isWhole)})`)
  const turn = (page: Page, id: string) => page.evaluate(`window.probe.turns['${id}']`) as Promise<Turn>
  const shows = (page: Page, id: string, n: number) =>
    until(async () => (await turn(page, id)).shown === n, `frame ${String(n)}`)
  const phase = (page: Page) => page.evaluate(`window.probe.phase()`)

  describe('joined before the machinery has come', () => {
    /** Its file waits for `come`. */
    async function slowed() {
      const { promise, resolve: come } = Promise.withResolvers<void>()
      const file = await stand.machinery()
      const { page, context } = await stand.openTab(browser, {
        path: '/?seeded',
        isOn: false,
        prepare: (own) => own.route(`**/${file}`, (route) => promise.then(() => route.continue())),
      })
      contexts.push(context)
      return { page, come }
    }

    test('it waits, and each joining before it is told of its end', async () => {
      const [id, gone] = [`early-${engine}`, `gone-early-${engine}`]
      const { page, come } = await slowed()
      const from0 = stand.network.asked.length
      await follow(page, id)
      await follow(page, gone)
      await page.evaluate(`window.probe.turns['${gone}'].leave()`)
      for (const n of from(1, 3)) await write(id, n)
      await follow(page, id)
      expect((await turn(page, id)).events).toEqual(['snapshot empty', 'snapshot of a part', 'taken'])
      come()
      await until(async () => (await turn(page, id)).events.at(-1) === 'joined', 'joined')
      await write(id, 4)
      await shows(page, id, 4)
      expect(await turn(page, id)).toMatchObject({ frames: 1 })
      expect((await turn(page, gone)).events).toEqual(['snapshot empty'])
      const passes = stand.network.asked.slice(from0).filter((path) => path.endsWith('/pass'))
      expect(passes).toEqual([`/api/turn/${id}/pass`])
      /* The way out that was given before still leads out. */
      await page.evaluate(`window.probe.turns['${id}'].leave()`)
      await write(id, 5)
      await Bun.sleep(300)
      expect((await turn(page, id)).shown).toBe(4)
    })

    test('the person has signed out meanwhile: it is closed', async () => {
      const id = `early-out-${engine}`
      const { page, come } = await slowed()
      await follow(page, id)
      /* The page's own first question about him is answered: an answer that comes after the next one would sign him in again. */
      await until(async () => (await page.evaluate(`window.probe.rights() !== undefined`)) === true, 'the person')
      await page.context().clearCookies()
      await page.evaluate(`window.probe.readSession()`)
      await until(async () => (await turn(page, id)).events.at(-1) === 'closed', 'closed')
      come()
    })
  })

  test('whoever has no right hears nothing and does not ask again; whoever has hears it', async () => {
    const id = `of-owner-${engine}`
    const [owner, stranger] = [await open(`owner-${engine}`), await open()]
    await Promise.all([follow(owner, id), follow(stranger, id)])
    for (const n of from(1, 5)) await write(id, n)
    await shows(owner, id, 5)
    await Bun.sleep(1500)
    expect(await turn(stranger, id)).toMatchObject({ frames: 0, events: ['snapshot empty', 'refused'] })
  })

  test('the history does not reach back: the page is told, and its snapshot and the stream meet', async () => {
    const id = `short-${engine}`
    const page = await open()
    for (const n of from(1, 5)) await write(id, n)
    await fetch(`${stand.kit.api}/api/history_remove`, {
      method: 'POST',
      headers: { 'x-api-key': stand.kit.apiKey },
      body: JSON.stringify({ channel: `stream:my-app.${id}` }),
    })
    await follow(page, id, true)
    await until(async () => (await turn(page, id)).events.at(-1) === 'joined', 'joined again')
    await write(id, 6)
    await shows(page, id, 6)
    expect(await turn(page, id)).toMatchObject({
      frames: 1,
      events: ['snapshot empty', 'lost', 'snapshot of a part', 'taken', 'joined'],
    })
  })

  test('a snapshot the history never reaches back to: asked again and again, but slower and slower, and the connection stands', async () => {
    const id = `gone-${engine}`
    const page = await open()
    const connects = stand.network.connects.length
    /* Over for more than an hour, or Valkey was emptied. */
    await stand.set({ turns: { [id]: { n: 5, position: { offset: 5, epoch: 'gone' } } } })
    await follow(page, id)
    await Bun.sleep(5000)
    const losses = (await turn(page, id)).events.filter((event) => event === 'lost').length
    /* At once, at once again, after 1 s, after 2 more. */
    expect(losses).toBeWithin(3, 5)
    expect(stand.network.connects).toHaveLength(connects)

    /* A new snapshot waits for nothing that the former has earned; the pause under way ends first. */
    expect(await write(id, 6)).toMatchObject({ is: 'written' })
    await until(async () => (await turn(page, id)).events.at(-1) === 'joined', 'joined from the new snapshot')
    await write(id, 7)
    await shows(page, id, 7)
  })

  test('the last frame has reached no socket: found by the word that Valkey was away', async () => {
    const id = `unheard-${engine}`
    const page = await open()
    await follow(page, id)
    await write(id, 1)
    await shows(page, id, 1)
    stand.network.isMute = true
    await write(id, 2)
    await Bun.sleep(200)
    stand.network.isMute = false
    await Bun.sleep(500)
    expect((await turn(page, id)).shown).toBe(1)
    await stand.publish('all', { t: '@resync' })
    await shows(page, id, 2)
    await write(id, 3)
    await shows(page, id, 3)
    expect(await turn(page, id)).toMatchObject({ frames: 3, events: ['snapshot empty', 'joined', 'joined'] })
  })

  test('Centrifugo without streams is no lack of a right', async () => {
    const id = `none-${engine}`
    const page = await open()
    stand.network.hasNoStreams = true
    try {
      await follow(page, id)
      await until(async () => (await turn(page, id)).events.length > 1, 'the end')
      expect((await turn(page, id)).events).toEqual(['snapshot empty', 'off'])
    } finally {
      stand.network.hasNoStreams = false
    }
  })

  test('joined again in the same tab, each frame is shown once, and the former is told', async () => {
    const id = `twice-${engine}`
    const page = await open()
    await follow(page, id)
    for (const n of from(1, 3)) await write(id, n)
    await shows(page, id, 3)
    await follow(page, id)
    for (const n of from(4, 6)) await write(id, n)
    await shows(page, id, 6)
    expect(await turn(page, id)).toMatchObject({
      frames: 6,
      events: ['snapshot empty', 'joined', 'snapshot of a part', 'taken', 'joined'],
    })
  })

  test('another person has signed in: the stream of the former one is left', async () => {
    const id = `former-${engine}`
    const page = await open()
    await follow(page, id)
    await until(async () => (await turn(page, id)).events.includes('joined'), 'joined')
    await page.context().addCookies([{ name: 'user', value: `next-${engine}`, url: stand.origin }])
    await page.evaluate(`window.probe.readSession()`)
    await until(async () => (await turn(page, id)).events.at(-1) === 'closed', 'closed')
    await until(async () => (await phase(page)) === 'live', 'connected as the next person')
    await write(id, 1)
    await Bun.sleep(300)
    expect((await turn(page, id)).frames).toBe(0)
  })

  test('a connection closed for good is opened again by whoever joins', async () => {
    const id = `closed-${engine}`
    const page = await open()
    stand.cut(3503, 'force disconnect')
    await until(async () => (await phase(page)) === 'closed', 'closed for good')
    await follow(page, id)
    await write(id, 1)
    await shows(page, id, 1)
    expect(await phase(page)).toBe('live')
  })
})
