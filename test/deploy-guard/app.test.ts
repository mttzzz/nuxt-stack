import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, chromium, firefox, webkit } from 'playwright-core'

import { type App, assetWith, buildFixture, openApp, startUpstream, until, type Upstream } from './helpers/app.ts'
import { openTab, type Tab } from './helpers/tab.ts'

/* Guard on a production build: a real server's headers and failures in a real browser. The browser checks what a person would see:
   which documents the tab loaded, where it ended up and what went into the report.

   `GUARD_BROWSER=firefox|webkit` runs on another engine: leaving a page and a failed import work differently there. */

setDefaultTimeout(60_000)

const engine = { chromium, firefox, webkit }[process.env.GUARD_BROWSER ?? 'chromium']!

let browser: Browser
let plain: Upstream
let behindCdn: Upstream
const cleanups: (() => unknown)[] = []

beforeAll(async () => {
  await buildFixture('plain')
  ;[browser, plain, behindCdn] = await Promise.all([engine.launch(), startUpstream(false), startUpstream(true)])
})

afterAll(async () => {
  await Promise.all([browser?.close(), plain?.stop(), behindCdn?.stop()])
})

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

declare global {
  /** Brings the tab out of the background; set by `startHidden`. */
  var showTab: () => void
}

const entryFile = () => assetWith('chunk-reload:attempts')
const homeChunk = () => assetWith('show link')
const aboutChunk = () => assetWith('about release-1')

function see(tab: Tab, id: string): Promise<void> {
  return tab.page.getByTestId(id).waitFor()
}

function click(tab: Tab, name: string): Promise<void> {
  return tab.page.getByRole('button', { name, exact: true }).click()
}

async function visit(upstream: Upstream): Promise<{ app: App; tab: Tab }> {
  const app = openApp(upstream)
  const tab = await openTab(browser, app)
  cleanups.push(() => tab.page.context().close(), app.stop)
  return { app, tab }
}

async function openHome(upstream: Upstream): Promise<{ app: App; tab: Tab }> {
  const { app, tab } = await visit(upstream)
  await tab.open('/')
  await see(tab, 'home')
  return { app, tab }
}

/* The verdict on a chunk is a series of checks with pauses: "the tab was left alone" can be asserted only after it. */
async function verdict(tab: Tab): Promise<(typeof tab.reports)[number]> {
  await until(() => tab.reports.length > 0, 'guard не вынес вердикт')
  return tab.reports[0]!
}

/* The tab is in the background until the test calls `showTab()` in it. The retry document is already on screen. */
async function startHidden(tab: Tab): Promise<void> {
  await tab.page.addInitScript(() => {
    let state = location.search.includes('sdg-retry') ? 'visible' : 'hidden'
    Object.defineProperty(document, 'visibilityState', { get: () => state })
    Object.assign(globalThis, {
      showTab() {
        state = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
      },
    })
  })
}

async function headersOf(path: string, accept = '*/*') {
  const response = await fetch(plain.url + path, { headers: { accept }, redirect: 'manual' })
  return {
    status: response.status,
    cache: response.headers.get('cache-control'),
    build: response.headers.get('x-app-build-id'),
  }
}

describe('заголовки сервера', () => {
  const HTML = 'text/html,application/xhtml+xml'
  const NO_STORE_HTML = 'no-cache, no-store, must-revalidate'

  test.each([
    ['страница не кешируется', '/', HTML, 200, NO_STORE_HTML],
    ['страница любого маршрута приложения — тоже', '/about?x=1', HTML, 200, NO_STORE_HTML],
    ['навигация главнее заголовка ручки', '/api/own', HTML, 200, NO_STORE_HTML],
    ['API без своего заголовка не кешируется', '/api/plain', '*/*', 200, 'no-store'],
    ['заголовок ручки сохраняется', '/api/own', '*/*', 200, 'private, max-age=60'],
    ['заголовок готового Response — тоже', '/api/own-response', '*/*', 200, 'private, max-age=60'],
    ['заголовок ответа чужого сервера — тоже', '/api/proxied', '*/*', 200, 'private, max-age=60'],
    ['правило проекта главнее', '/api/by-rule', '*/*', 200, 'private, max-age=60'],
    ['редирект', '/api/redirect', '*/*', 302, 'no-store'],
  ])('%s: %s', async (_name, path, accept, status, cache) => {
    expect(await headersOf(path, accept)).toEqual({ status, cache, build: expect.stringMatching(/^[\w-]{36}$/) })
  })

  test.each([
    ['сборки', () => `/_nuxt/${entryFile()}`, '/_nuxt/missing.js'],
    ['своего маршрута под immutablePrefixes', () => '/files/font.woff2', '/files/missing.woff2'],
  ])('файл %s — immutable, а его отсутствие браузер не запоминает', async (_name, present, absent) => {
    const found = await headersOf(present())
    const missing = await headersOf(absent)

    expect(found).toEqual({ status: 200, cache: 'public, max-age=31536000, immutable', build: expect.any(String) })
    expect(missing).toMatchObject({ status: 404, build: found.build })
    expect(missing.cache ?? '').not.toContain('immutable')
  })

  test('ошибка тоже называет сборку, и это сборка страницы', async () => {
    const { status, build } = await headersOf('/api/boom')
    const html = await (await fetch(plain.url)).text()

    expect(status).toBe(418)
    expect(html).toContain(`buildId:"${build}"`)
  })

  test('документ автоповтора ссылается только на свой origin, обычный — на CDN', async () => {
    const [usual, retry, lookalike] = await Promise.all(
      ['/', '/?sdg-retry=chunk', '/?q=sdg-retry'].map(async (path) => (await fetch(behindCdn.url + path)).text()),
    )

    expect(usual).toContain(`src="${behindCdn.cdnUrl}/_nuxt/${entryFile()}"`)
    expect(lookalike).toBe(usual)
    expect(retry).not.toContain(behindCdn.cdnUrl)
    expect(retry).toBe(usual?.replaceAll(`${behindCdn.cdnUrl}/_nuxt/`, '/_nuxt/').replaceAll(behindCdn.cdnUrl, ''))
  })
})

test('a picture of `public/` comes from the site itself: the rollout does not put it on the CDN', async () => {
  const { app, tab } = await openHome(behindCdn)
  const logo = tab.page.getByTestId('logo')

  expect(await logo.evaluate((image: HTMLImageElement) => image.src)).toBe(`${app.url}/logo.svg`)
  await until(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth === 8), 'the picture is not drawn')
})

describe('страница ещё не загрузилась', () => {
  test('дорога до CDN закрыта → один повтор, дальше всё со своего origin, адрес чист', async () => {
    const { app, tab } = await visit(behindCdn)
    await tab.blockCdn()
    const cdnRequests: string[] = []
    tab.page.on('request', (request) => {
      if (tab.documents.length > 1 && request.url().startsWith(app.cdnUrl)) cdnRequests.push(request.url())
    })

    await tab.open('/?x=1#top')
    await see(tab, 'home')

    expect(tab.documents).toEqual(['/?x=1', '/?x=1&sdg-retry=entry'])
    expect(tab.path()).toBe('/?x=1#top')
    await click(tab, '/about')
    await see(tab, 'about')
    expect(cdnRequests).toEqual([])
    expect(tab.reports).toEqual([])
  })

  test('после повтора вышла новая сборка → сервер берёт прежний чанк с CDN, перезагрузки нет', async () => {
    const { app, tab } = await visit(behindCdn)
    await tab.blockCdn()
    await tab.open('/')
    await see(tab, 'home')
    app.deploy()

    await click(tab, '/about')
    await tab.page.getByText('about release-1').waitFor()

    expect(tab.documents).toEqual(['/', '/?sdg-retry=entry'])
    expect(tab.reports).toEqual([])
  })

  test('чанка нет и на CDN → сервер отвечает 404 без кеша', async () => {
    const { status, headers } = await fetch(`${behindCdn.url}/_nuxt/missing.js`)
    expect([status, headers.get('cache-control')]).toEqual([404, 'no-store'])
  })

  test('чанк страницы не пришёл → один повтор', async () => {
    const { tab } = await visit(plain)
    /* For the whole of the first document: a fresh Chromium itself re-requests a module whose prefetch failed. */
    await tab.page.route(`**/_nuxt/${homeChunk()}`, (route) =>
      tab.documents.length > 1 ? route.continue() : route.abort(),
    )

    await tab.open('/')
    await see(tab, 'home')

    expect(tab.documents).toEqual(['/', '/?sdg-retry=chunk'])
    expect(tab.path()).toBe('/')
    expect(tab.reports).toEqual([])
  })

  test('не помог и повтор → экран и один отчёт; кнопка открывает страницу, когда сеть вернулась', async () => {
    const { app, tab } = await visit(plain)
    await tab.drop(entryFile())

    await tab.open('/?x=1')
    const screen = tab.page.getByRole('dialog', { name: 'Страница не загрузилась' })
    await screen.waitFor()

    expect(tab.documents).toEqual(['/?x=1', '/?x=1&sdg-retry=entry'])
    expect(tab.reports).toEqual([{ reason: 'retry-failed', kind: 'entry', url: `${app.url}/_nuxt/${entryFile()}` }])
    const look = await screen.evaluate((node) => {
      const { backgroundColor, fontFamily, fontSize } = getComputedStyle(node)
      return { backgroundColor, fontFamily, fontSize }
    })
    expect(look).toEqual({
      backgroundColor: 'rgb(11, 18, 32)',
      fontFamily: expect.stringMatching(/^"Example Sans", system-ui/u),
      fontSize: '16px',
    })

    await tab.restore()
    await screen.getByRole('button', { name: 'Обновить' }).click()
    await see(tab, 'home')
    expect(tab.path()).toBe('/?x=1')
  })

  /* While the retry has no response yet, the first document is alive: the error page is mounted in it,
     and a minute later its chunk fails too. The "leaving" mark lasts 10 s, so by then only the `retrying`
     phase keeps it silent. The minute takes 0.6 s: the page speeds up its timers itself, because Playwright
     cannot get into a document that has started a navigation: neither `evaluate` nor `clock`. */
  test('повтор идёт долго, и в первом документе падает ещё один чанк → он молчит; не помог и повтор → один экран и один отчёт', async () => {
    const { tab } = await visit(plain)
    await tab.page.addInitScript(() => {
      const { setTimeout: start } = globalThis
      Object.assign(globalThis, { setTimeout: (run: () => void, ms = 0) => start(run, ms / 100) })
    })
    const answer = Promise.withResolvers<void>()
    await tab.page.route(/[?&]sdg-retry=/, async (route) => {
      await answer.promise
      await route.continue()
    })
    const details = assetWith('details release-1')
    await tab.drop(homeChunk())
    /* Not `blip`: it waits for a request, while WebKit in a document being left refuses any load itself, before the network. */
    await tab.drop(details)

    await tab.open('/')
    /* Without this the silence proves nothing. Counting failures is not enough: the page chunk fails twice before mounting. */
    await until(() => tab.failures.some(({ vueMounted }) => vueMounted), 'после монтирования ничего не упало')
    /* A live tab with the same failure shows how long to wait: the guard answered it, so it would have answered here too. */
    const { tab: living } = await openHome(plain)
    await living.blip(details, () => click(living, 'details'))
    await verdict(living)
    answer.resolve()
    await tab.page.getByRole('dialog', { name: 'Страница не загрузилась' }).waitFor()

    expect(tab.documents).toEqual(['/', '/?sdg-retry=chunk'])
    expect(tab.reports).toEqual([expect.objectContaining({ reason: 'retry-failed', kind: 'chunk' })])
  })

  /* WebKit reports a stop in no way at all: `readyState` just stays `loading`. */
  test.skipIf(engine === webkit)(
    'загрузку остановили в фоновой вкладке → повтор, когда её открыли, не раньше',
    async () => {
      const { tab } = await visit(plain)
      await startHidden(tab)
      await tab.open('/?stall')
      await tab.page.waitForFunction(
        (file) => performance.getEntriesByType('resource').some(({ name }) => name.endsWith(file)),
        entryFile(),
      )

      await tab.page.evaluate(() => stop())
      await Bun.sleep(500)
      expect(tab.documents).toEqual(['/?stall'])

      await tab.page.evaluate(() => showTab())
      await see(tab, 'home')
      expect(tab.documents).toEqual(['/?stall', '/?stall&sdg-retry=stopped'])
      expect(tab.reports).toEqual([])
    },
  )

  test('прошлая страница обрывает свои загрузки, когда в окне уже новая → это не наш сбой: повтора нет', async () => {
    const { tab } = await visit(plain)
    /* This is what Safari does: the event is created in another window but arrives in this one. */
    await tab.page.addInitScript(() => {
      if (window !== top) return
      document.addEventListener('readystatechange', () => {
        if (document.readyState !== 'interactive') return
        const frame = document.body.appendChild(document.createElement('iframe'))
        const other = frame.contentWindow as unknown as typeof globalThis
        const payload = new TypeError('Importing a module script failed.')
        dispatchEvent(Object.assign(new other.Event('vite:preloadError'), { payload }))
      })
    })
    await tab.open('/')
    await see(tab, 'home')

    expect(tab.failures).toEqual([{ vueMounted: false }])
    expect(tab.documents).toEqual(['/'])
  })

  test('человек уже уходит на другую страницу → упавший чанк его не возвращает', async () => {
    const { tab } = await visit(plain)
    const chunk = await tab.hold(homeChunk())
    await tab.open('/')
    await chunk.requested()
    /* The app is already starting: Chromium silently aborts, for an outgoing document, whatever page parsing itself was loading. */
    await tab.page.waitForFunction(() => window.useNuxtApp !== undefined)

    await tab.page.evaluate(() => {
      location.href = '/about?delay=700'
    })
    await chunk.fail()
    await see(tab, 'about')

    expect(tab.documents).toEqual(['/', '/about?delay=700'])
  })

  test('браузер без import maps → понятный экран, приложение не стартует, ссылку можно скопировать', async () => {
    const { app, tab } = await visit(plain)
    await tab.page.addInitScript(() => {
      HTMLScriptElement.supports = () => false
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X)' })
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
      addEventListener('copy', () => {
        const field = document.activeElement
        document.title = field instanceof HTMLInputElement ? field.value : ''
      })
    })

    await tab.open('/about?x=1')
    const screen = tab.page.getByRole('dialog', { name: 'Версия iOS устарела' })
    await screen.getByRole('button', { name: 'Скопировать ссылку' }).click()

    await screen.getByText('Ссылка скопирована').waitFor()
    expect(await tab.page.title()).toBe(`${app.url}/about?x=1`)
    expect(await tab.page.getByTestId('about').count()).toBe(0)
    expect(tab.documents).toEqual(['/about?x=1'])
    expect(tab.reports).toEqual([{ reason: 'unsupported-browser', missing: 'importmap' }])
  })

  test('приложение не поднялось → отчёт различает «файл не пришёл» и «пришёл, но не запустился»', async () => {
    const [hanging, broken] = await Promise.all([visit(plain), visit(plain)])
    await hanging.tab.hold(entryFile())
    await broken.tab.page.route(`**/_nuxt/${entryFile()}`, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("не запустился")' }),
    )

    await Promise.all([hanging.tab.open('/'), broken.tab.open('/')])
    await until(() => hanging.tab.timeouts.length + broken.tab.timeouts.length === 2, 'сторож промолчал')

    const host = new URL(hanging.app.url).host
    const [network] = hanging.tab.timeouts
    expect(network).toMatchObject({ stage: 'network', host, vueMounted: false, domContentLoaded: false, errors: [] })
    expect(new Set(network!.pending)).toEqual(new Set([`${host}/_nuxt/${entryFile()}`]))
    expect(broken.tab.timeouts).toEqual([
      expect.objectContaining({
        stage: 'boot',
        pending: [],
        domContentLoaded: true,
        errors: [{ message: expect.stringContaining('не запустился'), source: expect.stringContaining(entryFile()) }],
      }),
    ])
  })

  test('сторож считает только время на экране: ни фоновая вкладка, ни сон — не ожидание', async () => {
    const { tab } = await visit(plain)
    const { clock } = tab.page
    await startHidden(tab)
    await clock.install({ time: 0 })
    const entry = await tab.hold(entryFile())
    await tab.open('/')
    await entry.requested()

    await clock.pauseAt(1000)
    await clock.runFor(60_000)
    await tab.page.evaluate(() => showTab())
    /* The laptop lid was closed for an hour. */
    await clock.fastForward(3_600_000)
    expect(tab.timeouts).toEqual([])

    await clock.runFor(60_000)
    await until(() => tab.timeouts.length > 0, 'сторож промолчал')
    expect(tab.timeouts).toEqual([expect.objectContaining({ timeoutMs: 3000, visibleMs: 3000 })])
    expect(tab.timeouts[0]!.hiddenMs).toBeGreaterThan(3_600_000)
  })
})

describe('приложение работает', () => {
  test('выкатка: страницы больше нет в сборке → одна загрузка, сразу на неё', async () => {
    const { app, tab } = await openHome(plain)
    app.deploy()

    await click(tab, '/about')
    await tab.page.getByText('about release-2').waitFor()

    expect(tab.documents).toEqual(['/', '/about?sdg-retry=chunk'])
    expect(tab.path()).toBe('/about')
    expect(tab.reports).toEqual([])
  })

  test('CDN отказал посреди работы → страница открывается со своего origin', async () => {
    const { tab } = await openHome(behindCdn)
    await tab.blockCdn()

    await click(tab, '/about')
    await see(tab, 'about')

    expect(tab.documents).toEqual(['/', '/about?sdg-retry=chunk'])
  })

  test.each<[string, (tab: Tab) => Promise<unknown>, (tab: Tab) => Promise<unknown>]>([
    ['сети нет', ({ page }) => page.context().setOffline(true), ({ page }) => page.context().setOffline(false)],
    [
      'шлюз отвечает «сервера нет»',
      ({ page }) => page.route('**/*', (route) => route.fulfill({ status: 503, body: 'no healthy upstream' })),
      ({ page }) => page.unrouteAll(),
    ],
  ])('%s → щелчок не роняет вкладку, а повтор открывает страницу', async (_name, cut, restore) => {
    const { tab } = await openHome(plain)
    await tab.page.getByTestId('draft').fill('набранное')
    await cut(tab)

    await click(tab, '/about')
    await until(() => tab.unreachable.length > 0, 'о неоткрывшейся странице не сказано')
    expect(await tab.page.getByTestId('draft').inputValue()).toBe('набранное')
    await tab.page.evaluate(() => openAgain())
    await until(() => tab.unreachable.length > 1, 'о второй неудаче не сказано')

    await restore(tab)
    await tab.page.evaluate(() => openAgain())
    await see(tab, 'about')
    expect(tab.documents).toEqual(['/'])
  })

  test('сеть моргнула на предзагрузке → вкладка не тронута, ссылка работает', async () => {
    const { tab } = await openHome(plain)

    await tab.blip(aboutChunk(), () => click(tab, 'show link'))
    expect(await verdict(tab)).toMatchObject({ reason: 'not-stale', probes: ['200', '200', '200', '200'] })
    expect(tab.documents).toEqual(['/'])

    await tab.page.getByRole('link', { name: 'about link' }).click()
    await see(tab, 'about')
    expect(tab.documents).toEqual(['/'])
  })

  test('то же после выкатки: сборка другая, но прежний чанк ещё лежит на CDN → вкладка не тронута', async () => {
    const { app, tab } = await openHome(behindCdn)
    app.deploy()

    await tab.blip(aboutChunk(), () => click(tab, 'show link'))

    expect(await verdict(tab)).toMatchObject({ reason: 'not-stale' })
    expect(tab.documents).toEqual(['/'])
  })

  test('выкатка: предзагрузка нашла пропажу чанка → вкладка не тронута, а щелчок открывает новую сборку', async () => {
    const { app, tab } = await openHome(plain)
    app.deploy()

    const checked = tab.page.waitForResponse(
      (response) => response.url().endsWith(aboutChunk()) && response.request().resourceType() === 'fetch',
    )
    await click(tab, 'show link')
    expect((await checked).status()).toBe(404)
    await Bun.sleep(500)
    expect(tab.documents).toEqual(['/'])
    expect(tab.reports).toEqual([])

    await tab.page.getByRole('link', { name: 'about link' }).click()
    await tab.page.getByText('about release-2').waitFor()
    expect(tab.documents).toEqual(['/', '/about?sdg-retry=chunk'])
  })

  test('сеть моргнула на ленивом компоненте → вкладка не тронута, повторное открытие загружает его', async () => {
    const { tab } = await openHome(plain)

    await tab.blip(assetWith('details release-1'), () => click(tab, 'details'))
    expect(await verdict(tab)).toMatchObject({ reason: 'not-stale' })
    await click(tab, 'details')
    await click(tab, 'details')
    await see(tab, 'details')

    expect(tab.documents).toEqual(['/'])
  })

  test('стиль страницы не пришёл → страница открыта, вкладка не тронута', async () => {
    const { app, tab } = await openHome(plain)
    const css = assetWith('#010203', '.css')

    await tab.blip(css, () => click(tab, '/styled'))
    await see(tab, 'styled')

    expect(await verdict(tab)).toMatchObject({
      reason: 'not-stale',
      probes: ['200', '200', '200', '200'],
      /* Full URL: that is how the guard finds what to check. */
      message: `Error: Unable to preload CSS for ${app.url}/_nuxt/${css}`,
    })
    expect(tab.documents).toEqual(['/'])
  })

  test('чанк пришёл, но падает при исполнении → это ошибка кода: ни перезагрузки, ни отчёта guard', async () => {
    const { tab } = await openHome(plain)
    await tab.page.evaluate(() => {
      window.useNuxtApp!().hook('vue:error', (error) => {
        document.title = String(error)
      })
    })

    await click(tab, '/boom')
    await until(async () => (await tab.page.title()).includes('bytes'), 'ошибка исполнения не дошла до Vue')
    await Bun.sleep(500)

    expect(tab.documents).toEqual(['/'])
    expect(tab.reports).toEqual([])
  })

  test('человек уже уходит со страницы → упавший переход его не возвращает', async () => {
    const { tab } = await openHome(plain)
    const chunk = await tab.hold(aboutChunk())
    await click(tab, '/about')
    await chunk.requested()

    await tab.page.evaluate(() => {
      location.href = '/styled?delay=700'
    })
    await chunk.fail()
    await see(tab, 'styled')

    expect(tab.documents).toEqual(['/', '/styled?delay=700'])
    expect(tab.reports).toEqual([])
  })

  test.each([
    ['сразу открыл другую страницу', 0, '/about', '/about?sdg-retry=chunk'],
    ['позже открыл ленивый компонент', 60_000, 'details', '/?sdg-retry=chunk'],
  ])('человек скачал файл и %s → вкладка никуда не уходила, guard её чинит', async (_name, pause, button, retry) => {
    const { app, tab } = await visit(plain)
    await tab.page.clock.install()
    await tab.open('/')
    await see(tab, 'home')
    const download = tab.page.waitForEvent('download')
    /* A link to a file is also the start of leaving the page: `beforeunload` fires. */
    await tab.page.evaluate(() => {
      location.href = '/api/download'
    })
    await download
    app.deploy()

    await tab.page.clock.fastForward(pause)
    await click(tab, button)

    await until(() => tab.documents.at(-1) === retry, 'вкладка не обновилась')
  })

  test('человек передумал и открыл другую страницу → чанк прежнего перехода его не возвращает', async () => {
    const { tab } = await openHome(plain)
    const chunk = await tab.hold(aboutChunk())
    await click(tab, '/about')
    await chunk.requested()

    await click(tab, '/styled')
    await see(tab, 'styled')
    await chunk.fail()

    expect(await verdict(tab)).toMatchObject({ reason: 'not-stale' })
    expect(tab.path()).toBe('/styled')
    expect(tab.documents).toEqual(['/'])
  })
})
