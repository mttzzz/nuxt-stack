import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import type { Circle } from '../../src/realtime/protocol.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { type Stand, startStand, until } from './client-stand.ts'
import { openWindow } from './client-windows.ts'

/* Several tabs of one browser: a portal's production build, the locks and the channels of the engine itself. Only which tab is seen is
   played: Playwright keeps every page in sight (`client-windows.ts` has tabs that are hidden for real, in Chromium). */

setDefaultTimeout(60_000)

interface Probe {
  applied: number[]
  rang: number[]
  states: string[]
  phase: () => string | undefined
}
const probe = <Result>(page: Page, read: (probe: Probe) => Result): Promise<Result> =>
  page.evaluate(`(${String(read)})(window.probe)`)

const MINUTE = 61_000

let stand: Stand
beforeAll(async () => {
  stand = await startStand()
}, 180_000)
afterAll(() => stand?.stop())

/** The parent of a process; `0`: it is gone. */
function parentOf(pid: number): number {
  try {
    /* The name in brackets may hold anything. */
    return Number(
      readFileSync(`/proc/${String(pid)}/stat`, 'utf8')
        .split(') ')
        .at(-1)!
        .split(' ')[1],
    )
  } catch {
    return 0
  }
}

/** Other files run their browsers beside this one. */
function isOurs(pid: number): boolean {
  let at = pid
  while (at > 1 && at !== process.pid) at = parentOf(at)
  return at === process.pid
}

/** The processes WebKit runs our pages in. */
const webProcesses = (): number[] =>
  readdirSync('/proc')
    .filter((name) => /^\d+$/u.test(name))
    .filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('WebProcess')
      } catch {
        /* Gone meanwhile. */
        return false
      }
    })
    .map(Number)
    .filter(isOurs)

type Tab = Awaited<ReturnType<Stand['openTab']>> & { reads: () => Promise<string[]> }

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let context: BrowserContext | undefined
  let people = 0
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    stand.network.isMute = false
    await context?.close()
    context = undefined
    await until(() => stand.links.size === 0, 'все соединения закрыты')
  })

  /** A browser of one person. `prepare` runs in every page before anything else. */
  async function person({
    mayNotify = false,
    hasClock = true,
    prepare,
  }: { mayNotify?: boolean; hasClock?: boolean; prepare?: () => void } = {}) {
    people += 1
    const user = `${engine}-${String(people)}`
    const own = (context = await browser.newContext())
    if (hasClock) await own.clock.install()
    await own.addInitScript(
      (permission) => {
        Object.defineProperty(window, 'Notification', { configurable: true, value: { permission } })
      },
      mayNotify ? 'granted' : 'default',
    )
    if (prepare) await own.addInitScript(prepare)
    const tabs: Tab[] = []
    /** What a tab has read is known by the request, not by the person. */
    const turn = (page: Page, isShown: boolean) =>
      page.evaluate(
        (visibility) => {
          if (document.visibilityState === visibility) return
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
          document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
        },
        isShown ? 'visible' : 'hidden',
      )
    return {
      user,
      tabs,
      circle: `user/${user}` as Circle,
      context: own,
      /** Opened over the tab that was seen. */
      async open() {
        await Promise.all(tabs.map(({ page }) => turn(page, false)))
        const names: string[] = []
        const tab = await stand.openTab(own, {
          user,
          path: '/?seeded',
          prepare: async (page) =>
            page.on('request', (request) => {
              const { pathname } = new URL(request.url())
              if (pathname.startsWith('/api/read/')) names.push(pathname.slice('/api/read/'.length))
            }),
        })
        await until(() => names.length >= 5, 'первые чтения')
        await Bun.sleep(100)
        names.length = 0
        /* What is said not to be live goes by the rules of the project. */
        const opened = { ...tab, reads: async () => names.filter((name) => name !== 'countries').toSorted() }
        tabs.push(opened)
        return opened
      },
      /** Exactly these are seen from now on: none, one, or two windows side by side. */
      async show(...seen: Tab[]) {
        for (const { page } of tabs) if (!seen.some((tab) => tab.page === page)) await turn(page, false)
        for (const { page } of seen) await turn(page, true)
      },
      /** The clock of all the tabs goes on, their timers with it: as after a sleep. */
      async pass(ms = MINUTE) {
        await own.clock.fastForward(ms)
      },
      sockets: (count: number, ms?: number) =>
        until(() => stand.links.size === count, `соединений ${String(count)}, а не ${String(stand.links.size)}`, ms),
    }
  }

  const phase = (tab: Tab) => probe(tab.page, ({ phase: now }) => now())
  const lives = async (tab: Tab): Promise<void> => {
    try {
      await until(async () => (await phase(tab)) === 'live', 'вкладка на связи')
    } catch (error) {
      const steps = await tab.page.evaluate(() => Reflect.get(window, 'probe').steps() as unknown)
      throw new Error(JSON.stringify({ steps, problems: tab.problems, asked: stand.network.asked.slice(-20) }), {
        cause: error,
      })
    }
  }
  const rang = async (tabs: Tab[]) =>
    (await Promise.all(tabs.map((tab) => probe(tab.page, ({ rang: all }) => all)))).flat()

  test('ten tabs: a minute later one connection; a switch brings what was missed', async () => {
    const own = await person({ hasClock: false })
    for (let index = 0; index < 10; index += 1) await own.open()
    const [first] = own.tabs as [Tab]
    const last = own.tabs.at(-1)!
    expect(stand.links.size).toBeGreaterThan(5)
    await own.sockets(1, 65_000)
    expect(await phase(last)).toBe('live')
    expect(await phase(first)).toBe('parked')

    await stand.publish('group/team', { t: 'claims' })
    await until(async () => (await last.reads()).length === 1, 'видимая вкладка перечитала')
    await Bun.sleep(500)
    expect(await last.reads()).toEqual(['claims'])

    const connects = stand.network.connects.length
    await own.show(first)
    await until(async () => (await first.reads()).length === 1, 'вкладка догнала')
    await Bun.sleep(1000)
    expect(await first.reads()).toEqual(['claims'])
    expect(stand.network.connects.slice(connects)).toMatchObject([{ isRecovering: true }])
    for (const tab of own.tabs.slice(1, -1)) expect(await tab.reads()).toEqual([])
  }, 120_000)

  test('nothing was missed: a switch reads nothing and says nothing', async () => {
    const own = await person()
    const first = await own.open()
    await own.open()
    await own.pass()
    await own.sockets(1)
    await own.pass(5000)
    await own.show(first)
    await lives(first)
    await Bun.sleep(700)
    expect(await first.reads()).toEqual([])
    expect(await probe(first.page, ({ states }) => states)).toEqual(['off', 'live'])
  })

  test('ten tabs asleep wake up together: one connection, and one round of reads for the tab that is seen', async () => {
    const own = await person()
    for (let index = 0; index < 10; index += 1) await own.open()
    const seen = own.tabs.at(-1)!
    const [first] = own.tabs as [Tab]
    const connects = stand.network.connects.length
    /* Their sockets have died in the sleep, and nobody was told. */
    stand.network.isMute = true
    await stand.publish('group/team', { t: 'claims' })
    await own.context.clock.setSystemTime((await seen.page.evaluate(() => Date.now())) + 120_000)
    stand.network.isMute = false
    for (const { page } of own.tabs) {
      await page.evaluate(() => {
        for (const event of ['offline', 'online']) window.dispatchEvent(new Event(event))
      })
    }
    await own.sockets(1)
    await lives(seen)
    await Bun.sleep(1500)
    expect(stand.links.size).toBe(1)
    expect(await seen.reads()).toEqual(['claims'])
    for (const tab of own.tabs.slice(0, -1)) expect(await tab.reads()).toEqual([])
    expect(stand.network.connects.slice(connects)).toMatchObject([{ isRecovering: true }])

    await own.show(first)
    await until(async () => (await first.reads()).length === 1, 'показанная вкладка догнала')
  })

  test('two windows side by side: both hear, and the one left alone in sight takes the place', async () => {
    const own = await person()
    const [one, other] = [await own.open(), await own.open()]
    await own.show(one, other)
    await own.pass()
    await Promise.all([lives(one), lives(other)])
    await Bun.sleep(300)
    expect(stand.links.size).toBe(2)
    await stand.publish(own.circle, { t: 'claims' })
    await until(async () => (await one.reads()).length === 1 && (await other.reads()).length === 1, 'обе перечитали')

    await own.show(one)
    await one.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await own.pass()
    await own.sockets(1)
    expect(await phase(other)).toBe('parked')
    await lives(one)
  })

  describe('nobody looks', () => {
    let ofHolder: number[] = []
    /** How the tab that has the place goes. */
    const goes: Record<string, (tab: Tab) => Promise<void>> = {
      closed: ({ page }) => page.close(),
      frozen: async ({ page }) => {
        await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
      },
      'left for another page': async ({ page }) => {
        await page.goto(`${stand.origin}/plain`)
      },
      crashed: async ({ page, context: of }) => {
        const isGone = page.waitForEvent('crash')
        if (engine === 'chromium') {
          const session = await of.newCDPSession(page)
          void session.send('Page.crash').catch(() => {})
        } else {
          for (const pid of ofHolder) process.kill(pid, 'SIGKILL')
        }
        await isGone
      },
    }

    test.each(Object.keys(goes))('the holder is %s: another tab hears the notice, and rings', async (how) => {
      const own = await person({ mayNotify: true })
      const before = new Set(webProcesses())
      const holder = await own.open()
      ofHolder = webProcesses().filter((pid) => !before.has(pid))
      const others = [await own.open(), await own.open()]
      await own.show(holder)
      await own.show()
      await own.pass()
      await own.sockets(1)
      await goes[how]!(holder)
      await own.sockets(1)
      await until(async () => (await Promise.all(others.map(phase))).includes('live'), 'место занято другой')
      await stand.publish(own.circle, { t: 'notice', d: { id: 1 } })
      await until(async () => (await rang(others)).length === 1, 'прозвенело')
    })

    test('where no notice may be shown nobody waits for the place: what was missed comes with the return', async () => {
      const own = await person()
      const [other, holder] = [await own.open(), await own.open()]
      await own.show()
      await own.pass()
      await own.sockets(1)
      await holder.page.close()
      await own.sockets(0)
      own.tabs.pop()
      await stand.publish(own.circle, { t: 'notice', d: { id: 1 } })
      await Bun.sleep(300)
      expect(stand.links.size).toBe(0)
      await own.show(other)
      await until(async () => (await rang([other])).length === 1, 'прозвенело по возвращении')
    })
  })

  test('a notice rings in one of the tabs that hear it, and not again in one that comes back', async () => {
    const own = await person()
    const away = await own.open()
    await own.pass()
    const [one, other] = [await own.open(), await own.open()]
    await own.pass()
    await own.show(one, other)
    await Promise.all([lives(one), lives(other)])
    await own.sockets(2)
    for (const id of [1, 2, 3]) await stand.publish(own.circle, { t: 'notice', d: { id } })
    const applied = (tab: Tab) => probe(tab.page, ({ applied: all }) => all)
    await until(async () => (await applied(one)).length === 3 && (await applied(other)).length === 3, 'обе услышали')
    await Bun.sleep(1500)
    expect((await rang([one, other])).toSorted((left, right) => left - right)).toEqual([1, 2, 3])

    /* The locks of the three are given back, and only what is kept speaks. */
    await own.pass(10_000)
    await own.show(away)
    await until(async () => (await applied(away)).length === 3, 'вернувшаяся услышала')
    await Bun.sleep(1500)
    expect(await rang([away])).toEqual([])
  })

  test('nobody has the place, and two tabs hear the notices together: each rings once', async () => {
    const own = await person()
    const [one, other, holder] = [await own.open(), await own.open(), await own.open()]
    await own.show()
    await holder.page.close()
    own.tabs.pop()
    const ids = Array.from({ length: 10 }, (_, index) => index + 1)
    for (const id of ids) await stand.publish(own.circle, { t: 'notice', d: { id } })
    await until(async () => (await rang([one, other])).length >= ids.length, 'прозвенели все')
    await Bun.sleep(1500)
    expect((await rang([one, other])).toSorted((left, right) => left - right)).toEqual(ids)
  })

  test('the number in the title of a tab out of sight is that of the browser', async () => {
    const own = await person()
    const away = await own.open()
    const seen = await own.open()
    await own.pass()
    await own.sockets(1)
    await stand.publish(own.circle, { t: 'notice', d: { id: 1, unread: 7 } })
    await until(async () => (await seen.page.title()) === '(7) Заявки', 'число у видимой')
    await until(async () => (await away.page.title()) === '(7) Заявки', 'число у скрытой')
    expect(await phase(away)).toBe('parked')
    expect(await away.reads()).toEqual([])
  })

  test.each([
    [
      'has no locks',
      () => {
        Reflect.deleteProperty(Navigator.prototype, 'locks')
      },
    ],
    [
      'refuses them to the page',
      () => {
        navigator.locks.request = () => Promise.reject(new DOMException('no', 'SecurityError'))
      },
    ],
  ])('a browser that %s: every tab keeps its connection, and rings', async (_how, prepare) => {
    const own = await person({ prepare })
    const away = await own.open()
    /* It has to be seen once: a tab opened out of sight asks for no place, and does not learn that it is refused one. */
    await lives(away)
    const seen = await own.open()
    await own.pass()
    await Promise.all([lives(away), lives(seen)])
    await Bun.sleep(300)
    expect(stand.links.size).toBe(2)
    await stand.publish(own.circle, { t: 'notice', d: { id: 1 } })
    await until(async () => (await rang([seen])).length + (await rang([away])).length > 0, 'прозвенело')
  })
  if (engine === 'chromium') {
    test('really hidden and really frozen: one connection, the next tab takes over, and the first comes back', async () => {
      /* The headless shell has no tabs that hide each other. */
      const own = await chromium.launch({ channel: 'chromium' })
      const user = 'hidden'
      const windows = await openWindow(own, { origin: stand.origin, user })
      await windows.allowNotices()
      const now = (tab: { evaluate: <Result>(text: string) => Promise<Result> }) =>
        tab.evaluate<string | undefined>('window.probe?.phase()')
      const tabs: Awaited<ReturnType<(typeof windows)['open']>>[] = []
      for (let index = 0; index < 3; index += 1) {
        const tab = await windows.open(`${stand.origin}/?seeded`)
        tabs.push(tab)
        await until(async () => (await now(tab)) === 'live', 'вкладка на связи')
      }
      const [first, second, holder] = tabs as [(typeof tabs)[0], (typeof tabs)[0], (typeof tabs)[0]]
      await windows.open('about:blank')
      await until(() => stand.links.size === 1, 'одно соединение', 70_000)
      expect(await Promise.all(tabs.map(now))).toEqual(['parked', 'parked', 'live'])

      await holder.freeze()
      await until(async () => (await Promise.all([first, second].map(now))).includes('live'), 'место занято другой')
      expect(stand.links.size).toBe(1)
      await stand.publish(`user/${user}`, { t: 'notice', d: { id: 1 } })
      const rung = async () =>
        (await Promise.all([first, second].map((tab) => tab.evaluate<number[]>('window.probe.rang')))).flat()
      await until(async () => (await rung()).length === 1, 'прозвенело')

      await holder.resume()
      await holder.show()
      await until(async () => (await now(holder)) === 'live', 'первая вернулась')
      await until(() => stand.links.size === 1, 'снова одно')
      expect(await holder.evaluate<number[]>('window.probe.applied')).toEqual([1])
      expect(await holder.evaluate<number[]>('window.probe.rang')).toEqual([])
      await own.close()
    }, 120_000)
  }
})
