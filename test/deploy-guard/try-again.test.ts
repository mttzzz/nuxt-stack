import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { assetWith, buildFixture, openApp, startUpstream, until, type Upstream } from './helpers/app.ts'
import { openTab, type Tab } from './helpers/tab.ts'

/* «Страница не загрузилась» loads the page again by itself: a production build in a real browser. Every tab starts with that screen. */
setDefaultTimeout(60_000)

declare global {
  /** Takes the tab off the screen or brings it back; set by `start`. */
  var setShown: (isShown: boolean) => void
}

const PAUSE_MS = 15_000
/** What a load would have started by then. */
const MOMENT_MS = 400

let upstream: Upstream
let entryFile: string
beforeAll(async () => {
  await buildFixture('try-again')
  entryFile = assetWith('chunk-reload:attempts')
  upstream = await startUpstream(false)
})
afterAll(() => upstream?.stop())

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  const cleanups: (() => unknown)[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser?.close())
  afterEach(() => Promise.all(cleanups.splice(0).map((cleanup) => cleanup())))

  async function start(): Promise<Tab> {
    const app = openApp(upstream)
    const tab = await openTab(browser, app)
    cleanups.push(() => tab.page.context().close(), app.stop)
    await tab.page.addInitScript(() => {
      let state = 'visible'
      Object.defineProperty(document, 'visibilityState', { get: () => state })
      globalThis.setShown = (isShown) => {
        state = isShown ? 'visible' : 'hidden'
        document.dispatchEvent(new Event('visibilitychange'))
      }
    })
    await tab.page.clock.install()
    return tab
  }

  /** A tab with the screen; `script` goes ahead of every document. */
  async function visit(script?: () => void): Promise<Tab> {
    const tab = await start()
    if (script) await tab.page.addInitScript(script)
    await tab.drop(entryFile)
    await tab.open('/?x=1#top')
    await failed(tab, 2)
    return tab
  }

  /** The screen of the document with this number, its load event behind it. */
  async function failed(tab: Tab, count: number): Promise<void> {
    await until(() => tab.documents.length === count, `document ${count} was not asked for`)
    await tab.page.getByRole('dialog', { name: 'Страница не загрузилась' }).waitFor()
    await tab.page.waitForLoadState('load')
  }
  async function stands(tab: Tab, count: number): Promise<void> {
    await Bun.sleep(MOMENT_MS)
    expect(tab.documents.slice(count)).toEqual([])
    await tab.page.getByRole('dialog', { name: 'Страница не загрузилась' }).waitFor()
  }
  const returnTo = (tab: Tab) =>
    tab.page.evaluate(() => {
      setShown(false)
      setShown(true)
    })
  const blink = async ({ page }: Tab): Promise<void> => {
    await page.context().setOffline(true)
    await page.waitForFunction(() => !navigator.onLine)
    await page.context().setOffline(false)
  }
  /* Sooner than the pause: a try that had to wait for it would be seen here. */
  const home = (tab: Tab) => tab.page.getByTestId('home').waitFor({ timeout: 8000 })

  test('the network is back: the page opens, at its own address', async () => {
    const tab = await visit()
    await tab.restore()
    await tab.page.context().setOffline(true)
    /* Nothing to load without a network: the browser would put its own error page in place of the screen. */
    await returnTo(tab)
    await stands(tab, 2)

    await tab.page.context().setOffline(false)
    await home(tab)
    expect(tab.documents).toEqual(['/?x=1', '/?x=1&sdg-retry=entry', '/?x=1&sdg-retry=back'])
    expect(tab.path()).toBe('/?x=1#top')
  })

  test('the network is back while the tab is away: the page opens when the person returns', async () => {
    const tab = await visit()
    await tab.restore()
    await tab.page.evaluate(() => setShown(false))
    await blink(tab)
    await stands(tab, 2)

    await tab.page.evaluate(() => setShown(true))
    await home(tab)
  })

  test('the tab is taken out of the back-forward cache: the page opens', async () => {
    const tab = await visit()
    await tab.restore()
    await tab.page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await home(tab)
  })

  test('a person looks at a page that fails after every load: nothing moves', async () => {
    const tab = await visit()
    await tab.page.clock.runFor(4 * PAUSE_MS)
    await stands(tab, 2)
  })

  test('15 s between two loads, and an event within them waits for their end; the failure is reported once', async () => {
    const tab = await visit()
    await returnTo(tab)
    await failed(tab, 3)

    await returnTo(tab)
    await blink(tab)
    await tab.page.clock.runFor(PAUSE_MS - 5000)
    await stands(tab, 3)
    await tab.page.clock.runFor(5000)
    await failed(tab, 4)
    await tab.page.clock.runFor(4 * PAUSE_MS)
    await stands(tab, 4)

    expect(tab.reports).toEqual([expect.objectContaining({ reason: 'retry-failed', kind: 'entry' })])
  })

  test('the button does not wait for the pause', async () => {
    const tab = await visit()
    await returnTo(tab)
    await failed(tab, 3)
    await returnTo(tab)
    await tab.restore()
    await tab.page.getByRole('button', { name: 'Обновить' }).click()
    await home(tab)
    expect(tab.documents.slice(3)).toEqual(['/?x=1&sdg-retry=entry'])
  })

  test('`sessionStorage` is forbidden: one try, and then the button alone', async () => {
    const tab = await visit(() => {
      Object.defineProperty(globalThis, 'sessionStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError')
        },
      })
    })
    await returnTo(tab)
    await failed(tab, 3)
    await returnTo(tab)
    await tab.page.clock.runFor(4 * PAUSE_MS)
    await returnTo(tab)
    await stands(tab, 3)

    await tab.restore()
    await tab.page.getByRole('button', { name: 'Обновить' }).click()
    await home(tab)
  })

  test('the server does not answer: the screen stays, and the page opens once it does', async () => {
    const tab = await visit()
    await tab.restore()
    let isDown = true
    await tab.page.route('**/?x=1', (route) =>
      isDown ? route.fulfill({ status: 503, body: 'no healthy upstream' }) : route.continue(),
    )
    await returnTo(tab)
    await tab.page.clock.runFor(2 * PAUSE_MS)
    await stands(tab, 2)

    isDown = false
    await tab.page.clock.runFor(PAUSE_MS)
    await home(tab)
  })

  test('the person is leaving for another page: they are not taken back', async () => {
    const tab = await visit()
    await tab.restore()
    await tab.page.evaluate(() => {
      addEventListener('beforeunload', () => dispatchEvent(new Event('online')))
      location.href = '/about?delay=700'
    })
    await tab.page.getByTestId('about').waitFor()
    expect(tab.documents.slice(2)).toEqual(['/about?delay=700'])
  })
  test('a browser too old for the app: its screen does not load anything again', async () => {
    const tab = await start()
    await tab.page.addInitScript(() => {
      HTMLScriptElement.supports = () => false
    })
    await tab.open('/')
    const screen = tab.page.getByRole('dialog', { name: /устарел/u })
    await screen.waitFor()
    await returnTo(tab)
    await Bun.sleep(MOMENT_MS)
    expect(tab.documents).toEqual(['/'])
    await screen.waitFor()
  })
})
