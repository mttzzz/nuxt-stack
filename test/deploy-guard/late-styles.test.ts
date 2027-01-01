import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { assetWith, buildFixture, openApp, startUpstream, until, type Upstream } from './helpers/app.ts'
import { openTab, type Tab } from './helpers/tab.ts'

/* The stylesheet of <head> is late: a production build in a real browser. */
setDefaultTimeout(60_000)

declare global {
  /** Frames the browser has drawn: none while a stylesheet holds the page. */
  var drawn: number
  /** Of them, with the app on the page and its styles not there. */
  var bare: number
}

let upstream: Upstream
let stylesheet: string
let entryFile: string
beforeAll(async () => {
  await buildFixture('late-styles')
  stylesheet = assetWith('example-sans', '.css')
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

  async function visit(): Promise<Tab> {
    const app = openApp(upstream)
    const tab = await openTab(browser, app)
    cleanups.push(() => tab.page.context().close(), app.stop)
    await tab.page.addInitScript(() => {
      Object.assign(globalThis, { drawn: 0, bare: 0 })
      const look = (): void => {
        drawn += 1
        /* The styles of the fixture take the margin away. */
        if (document.querySelector('[data-testid="home"]') && getComputedStyle(document.body).marginTop !== '0px')
          bare += 1
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    return tab
  }

  /** Holds the file back until the returned function is called. */
  async function late(
    { page }: Tab,
    file: string,
  ): Promise<{ asked: () => number; send: () => void; drop: () => void }> {
    const answer = Promise.withResolvers<'continue' | 'abort'>()
    cleanups.push(() => answer.resolve('abort'))
    let asked = 0
    await page.route(`**/_nuxt/${file}`, async (route) => {
      asked += 1
      await route[await answer.promise]().catch(() => {})
    })
    return {
      asked: () => asked,
      send: () => answer.resolve('continue'),
      drop: () => answer.resolve('abort'),
    }
  }
  const dots = (tab: Tab) => tab.page.locator('[data-sdg-loading] i').first()
  const home = (tab: Tab) => tab.page.getByTestId('home')
  const mediaOf = ({ page }: Tab) =>
    page.evaluate(() => document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')!.media)

  test('the loading screen is seen, and the app comes only with its look', async () => {
    const tab = await visit()
    const styles = await late(tab, stylesheet)
    await tab.open('/')
    await until(() => tab.page.evaluate(() => drawn > 30), 'the browser draws nothing')
    await dots(tab).waitFor()
    /* The app has started and waits. */
    await tab.page.waitForFunction(() => window.useNuxtApp !== undefined)
    await Bun.sleep(500)
    expect(await home(tab).count()).toBe(0)

    styles.send()
    await home(tab).waitFor()
    await Bun.sleep(300)
    expect(await tab.page.evaluate(() => bare)).toBe(0)
    expect(await mediaOf(tab)).toBe('')
    expect(styles.asked()).toBe(1)
    expect(tab.documents).toEqual(['/'])
  })

  test('the styles never come: the report names them', async () => {
    const tab = await visit()
    await late(tab, stylesheet)
    await tab.open('/')
    await until(() => tab.timeouts.length > 0, 'the watchdog is silent')
    expect(tab.timeouts).toEqual([
      expect.objectContaining({ stage: 'network', pending: [expect.stringContaining(stylesheet)] }),
    ])
  })

  test('the late styles fail: the app opens without them, as before', async () => {
    const tab = await visit()
    const styles = await late(tab, stylesheet)
    await tab.open('/')
    await dots(tab).waitFor()
    styles.drop()
    await home(tab).waitFor()
  })

  test('the styles have failed at once and the app is slow: it does not wait for them', async () => {
    const tab = await visit()
    await tab.drop(stylesheet)
    const entry = await late(tab, entryFile)
    await tab.open('/')
    await Bun.sleep(3000)
    entry.send()
    await home(tab).waitFor()
  })

  test('the styles are there and the app is slow: they are not touched', async () => {
    const tab = await visit()
    await late(tab, entryFile)
    await tab.open('/')
    await Bun.sleep(3000)
    expect(await mediaOf(tab)).toBe('')
  })

  test('styles the project itself brings in late are not touched', async () => {
    const tab = await visit()
    const answer = Promise.withResolvers<void>()
    cleanups.push(answer.resolve)
    await tab.page.route('**/deferred.css', async (route) => {
      await answer.promise
      await route.fulfill({ contentType: 'text/css', body: 'p{}' }).catch(() => {})
    })
    await late(tab, stylesheet)
    await tab.page.addInitScript(() => {
      const link = Object.assign(document.createElement('link'), {
        rel: 'stylesheet',
        href: '/deferred.css',
        media: 'print',
      })
      link.addEventListener('load', () => (link.media = 'all'))
      new MutationObserver((_, observer) => {
        if (!document.head) return
        observer.disconnect()
        document.head.append(link)
      }).observe(document, { childList: true, subtree: true })
    })
    await tab.open('/')
    await dots(tab).waitFor()
    const media = () =>
      tab.page.evaluate(() => document.querySelector<HTMLLinkElement>('link[href="/deferred.css"]')!.media)
    expect(await media()).toBe('print')
    answer.resolve()
    await until(async () => (await media()) === 'all', 'the styles of the project are off')
  })

  test('a page without our loading screen stays as it is: it would be seen without its look', async () => {
    const tab = await visit()
    await late(tab, stylesheet)
    await tab.page.route('**/', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace('<div data-sdg-loading', '<div data-own') })
    })
    await tab.open('/')
    await Bun.sleep(3000)
    expect(await tab.page.evaluate(() => drawn)).toBe(0)
  })
})
