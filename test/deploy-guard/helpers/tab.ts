import type { Browser, Page, Route } from 'playwright-core'

import type { LoadTimeoutDetail } from '../../../src/deploy-guard/events.ts'
import { type App, until } from './app.ts'

declare global {
  /** Passes a guard event to the test; set by `openTab`. */
  var reportToTest: (type: string, detail: unknown) => void
  /** "Retry" from the last `app:page-unreachable`; set by `openTab`. */
  var openAgain: () => void
}

export interface Tab {
  page: Page
  /** The tab's document URLs in order, without origin: a reload is a new document, in-app navigation is not. */
  documents: string[]
  /** `app:chunk-reload-blocked` over the tab's whole lifetime; the error is stored as text in `message`. */
  reports: Record<string, unknown>[]
  /** `app:load-timeout` over the tab's whole lifetime. */
  timeouts: LoadTimeoutDetail[]
  /** `vite:preloadError` over the tab's whole lifetime: was the app mounted when the page learned of the chunk failure. */
  failures: { vueMounted: boolean }[]
  /** `app:page-unreachable` over the tab's whole lifetime. */
  unreachable: unknown[]
  /** Abort requests for the file until `restore()`. */
  drop: (file: string) => Promise<void>
  restore: () => Promise<void>
  /** Hold the file: no response until `fail()` aborts all its requests, like a network drop. Later ones pass. */
  hold: (file: string) => Promise<{ requested: () => Promise<void>; fail: () => Promise<void> }>
  /** The network blinked while `action` was loading the file. Not "abort one request": Chromium re-requests a failed preload by itself. */
  blip: (file: string, action: () => Promise<void>) => Promise<void>
  /** This client has no route to the CDN. */
  blockCdn: () => Promise<void>
  open: (path: string) => Promise<void>
  /** Path and query of the current address. */
  path: () => string
}

export async function openTab(browser: Browser, app: App, { hasTouch = false } = {}): Promise<Tab> {
  const context = await browser.newContext({ colorScheme: 'dark', hasTouch })
  const page = await context.newPage()
  const documents: string[] = []
  const reports: Tab['reports'] = []
  const timeouts: LoadTimeoutDetail[] = []
  const failures: Tab['failures'] = []
  const unreachable: unknown[] = []
  const events: Record<string, unknown[]> = {
    'app:chunk-reload-blocked': reports,
    'app:load-timeout': timeouts,
    'vite:preloadError': failures,
    'app:page-unreachable': unreachable,
  }

  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.push(request.url().replace(app.url, ''))
    }
  })
  await page.exposeFunction('reportToTest', (type: string, detail: unknown) => {
    events[type]!.push(detail)
  })
  await page.addInitScript(() => {
    /* A loaded headless Chromium stops calling idle callbacks, and NuxtLink waits for one before preloading.
       Without the API Nuxt uses a timer. */
    Object.assign(globalThis, { requestIdleCallback: undefined })
    for (const type of ['app:chunk-reload-blocked', 'app:load-timeout']) {
      addEventListener(type, (event) => {
        if (event instanceof CustomEvent) {
          const { error, ...detail } = event.detail
          reportToTest(type, error === undefined ? detail : { ...detail, message: String(error) })
        }
      })
    }
    addEventListener('app:page-unreachable', (event) => {
      if (!(event instanceof CustomEvent)) return
      globalThis.openAgain = event.detail.retry
      reportToTest('app:page-unreachable', null)
    })
    addEventListener('vite:preloadError', () => {
      reportToTest('vite:preloadError', { vueMounted: document.querySelector('[data-v-app]') !== null })
    })
  })

  const hold: Tab['hold'] = async (file) => {
    const held: Route[] = []
    let failed = false
    await page.route(`**/_nuxt/${file}`, async (route) => {
      if (failed) {
        await route.fallback()
        return
      }
      held.push(route)
    })
    return {
      requested: () => until(() => held.length > 0, `вкладка не запросила ${file}`),
      async fail() {
        failed = true
        await Promise.all(held.map((route) => route.abort('connectionreset')))
      },
    }
  }

  return {
    page,
    documents,
    reports,
    timeouts,
    failures,
    unreachable,
    hold,
    async drop(file) {
      await page.route(`**/_nuxt/${file}`, (route) => route.abort('connectionreset'))
    },
    restore: () => page.unrouteAll(),
    async blip(file, action) {
      const held = await hold(file)
      await action()
      await held.requested()
      await held.fail()
    },
    async blockCdn() {
      await page.route(`${app.cdnUrl}/**`, (route) => route.abort('connectionrefused'))
    },
    async open(path) {
      await page.goto(app.url + path, { waitUntil: 'commit' })
    },
    path: () => page.url().replace(app.url, ''),
  }
}
