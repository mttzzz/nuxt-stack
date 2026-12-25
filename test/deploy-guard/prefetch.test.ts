import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser } from 'playwright-core'
import type { Router } from 'vue-router'

import { engines } from '../errors/helpers/browsers.ts'
import { type App, assetWith, buildFixture, openApp, startUpstream, until, type Upstream } from './helpers/app.ts'
import { openTab, type Tab } from './helpers/tab.ts'

/* Page code is loaded in advance, here when the mouse hovers over a link. If it did not arrive, the user did
   not ask for it and must not notice: the tab with everything typed is intact, and a click opens the page. */

setDefaultTimeout(60_000)

const MENU = ['menu about', 'menu styled', 'menu settings']

let plain: Upstream
let behindCdn: Upstream

beforeAll(async () => {
  await buildFixture('prefetch')
  ;[plain, behindCdn] = await Promise.all([startUpstream(false), startUpstream(true)])
})

afterAll(async () => {
  await Promise.all([plain?.stop(), behindCdn?.stop()])
})

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  const cleanups: (() => unknown)[] = []

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser?.close())
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
  })

  /* A tab with a note in progress. `probes` are the responses received by the chunk check:
     the guard decides by them. */
  async function openDraft(upstream: Upstream, hasTouch = false): Promise<{ app: App; tab: Tab; probes: number[] }> {
    const app = openApp(upstream)
    const tab = await openTab(browser, app, { hasTouch })
    cleanups.push(() => tab.page.context().close(), app.stop)
    const probes: number[] = []
    const seen = (url: string, type: string, status: number): void => {
      if (type === 'fetch' && url.includes('/_nuxt/')) probes.push(status)
    }
    tab.page.on('response', (response) => seen(response.url(), response.request().resourceType(), response.status()))
    tab.page.on('requestfailed', (request) => seen(request.url(), request.resourceType(), 0))
    await tab.page.clock.install()
    await tab.open('/')
    await tab.page.getByTestId('draft').fill('набранное')
    /* Preloading waits for the first screen. */
    await tab.page.clock.fastForward(3000)
    return { app, tab, probes }
  }

  const link = (tab: Tab, name: string) => tab.page.getByRole('link', { name, exact: true })

  /* The mouse moved over the menu, and not one page arrived. */
  async function hover(tab: Tab, names: string[]): Promise<void> {
    for (const name of names) {
      const { length } = tab.failures
      await link(tab, name).hover()
      await until(() => tab.failures.length > length || tab.documents.length > 1, `«${name}» не предзагружалась`)
    }
  }

  /* The verdict is already in, and a reload, had one been started, would have had time to happen. */
  async function expectUntouched(tab: Tab): Promise<void> {
    await Bun.sleep(700)
    expect(tab.documents).toEqual(['/'])
    expect(await tab.page.getByTestId('draft').inputValue()).toBe('набранное')
  }

  test('после выкатки чанков меню нет → набранное цело, а щелчок открывает страницу новой сборки', async () => {
    const { app, tab, probes } = await openDraft(plain)
    app.deploy()

    await hover(tab, MENU)
    await until(() => probes.includes(404), 'guard не проверил чанк')
    await expectUntouched(tab)
    expect(tab.reports).toEqual([])

    await link(tab, 'menu settings').click()
    await tab.page.getByText('settings release-2').waitFor()
    expect(tab.documents).toEqual(['/', '/settings?sdg-retry=chunk'])
  })

  /* The page's own chunk has already failed, and only these two are left as reminders of the preload. */
  test.each([
    ['макет', 'макет настроек'],
    ['middleware', 'middleware настроек'],
  ])('%s страницы не доехал позже её самой → набранное цело', async (_name, text) => {
    const { app, tab, probes } = await openDraft(plain)
    const chunk = await tab.hold(assetWith(text))
    app.deploy()

    await hover(tab, ['menu settings'])
    await until(() => probes.includes(404), 'guard не проверил чанк')
    await chunk.requested()
    const { length } = tab.failures
    await chunk.fail()
    await until(() => tab.failures.length > length, `${text}: сбой не дошёл до страницы`)

    await expectUntouched(tab)
  })

  test('дорога до CDN закрыта → набранное цело, отчёт один на всё меню, а щелчок открывает страницу со своего origin', async () => {
    const { tab, probes } = await openDraft(behindCdn)
    await tab.blockCdn()

    await hover(tab, ['menu settings'])
    await until(() => tab.reports.length > 0, 'guard не вынес вердикт')
    await hover(tab, ['menu styled', 'menu about'])
    await expectUntouched(tab)
    expect(tab.reports).toEqual([expect.objectContaining({ reason: 'not-stale', probes: ['', '', '', ''] })])
    expect(probes).toHaveLength(4)

    await link(tab, 'menu about').click()
    await tab.page.getByTestId('about').waitFor()
    expect(tab.documents).toEqual(['/', '/about?sdg-retry=chunk'])
  })

  test('касание после выкатки: сперва предзагрузка, потом щелчок → страница новой сборки, и загрузка одна', async () => {
    const { app, tab } = await openDraft(plain, true)
    app.deploy()

    await link(tab, 'menu about').tap()
    await tab.page.getByText('about release-2').waitFor()
    await Bun.sleep(700)

    expect(tab.documents).toEqual(['/', '/about?sdg-retry=chunk'])
  })

  test('загрузчик страницы остаётся собой: по его тексту тест проекта узнаёт файл чанка', async () => {
    const { tab } = await openDraft(plain)

    const loader = await tab.page.evaluate(() => {
      const { useNuxtApp } = globalThis as unknown as { useNuxtApp: () => { $router: Router } }
      const load = useNuxtApp().$router.resolve('/about').matched[0]?.components?.default
      return typeof load === 'function' ? String(load) : ''
    })

    expect(loader).toContain(assetWith('about release-1'))
  })

  test('стиль страницы пропал, а её код цел → щелчок открывает её полной загрузкой, со стилем', async () => {
    const { tab } = await openDraft(plain)
    const css = assetWith('#010203', '.css')
    await tab.page.route(`**/_nuxt/${css}`, (route) =>
      tab.documents.length > 1 ? route.continue() : route.fulfill({ status: 404 }),
    )

    await tab.page.getByRole('button', { name: '/styled', exact: true }).click()
    await until(() => tab.documents.length > 1, 'страница осталась без стиля')
    await tab.page.getByTestId('styled').waitFor()

    expect(tab.documents).toEqual(['/', '/styled?sdg-retry=chunk'])
  })
})
