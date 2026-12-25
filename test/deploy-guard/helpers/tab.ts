import type { Browser, Page, Route } from 'playwright-core'

import type { LoadTimeoutDetail } from '../../../src/deploy-guard/events.ts'
import { type App, until } from './app.ts'

declare global {
  /** Отдаёт событие guard тесту; ставит `openTab`. */
  var reportToTest: (type: string, detail: unknown) => void
  /** «Повторить» из последнего `app:page-unreachable`; ставит `openTab`. */
  var openAgain: () => void
}

export interface Tab {
  page: Page
  /** Адреса документов вкладки по порядку, без origin: перезагрузка — новый документ, переход внутри приложения — нет. */
  documents: string[]
  /** `app:chunk-reload-blocked` за всю жизнь вкладки; ошибка — текстом в `message`. */
  reports: Record<string, unknown>[]
  /** `app:load-timeout` за всю жизнь вкладки. */
  timeouts: LoadTimeoutDetail[]
  /** `vite:preloadError` за всю жизнь вкладки: было ли приложение смонтировано, когда страница узнала о сбое чанка. */
  failures: { vueMounted: boolean }[]
  /** `app:page-unreachable` за всю жизнь вкладки. */
  unreachable: unknown[]
  /** Обрывать запросы файла до `restore()`. */
  drop: (file: string) => Promise<void>
  restore: () => Promise<void>
  /** Придержать файл: ответа нет, пока `fail()` не оборвёт все его запросы, как обрыв сети. Следующие проходят. */
  hold: (file: string) => Promise<{ requested: () => Promise<void>; fail: () => Promise<void> }>
  /** Сеть моргнула, когда `action` загружал файл. Не «оборвать один запрос»: Chromium сам перезапрашивает сорвавшуюся предзагрузку. */
  blip: (file: string, action: () => Promise<void>) => Promise<void>
  /** У этого клиента нет дороги до CDN. */
  blockCdn: () => Promise<void>
  open: (path: string) => Promise<void>
  /** Путь и query текущего адреса. */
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
    /* Нагруженный headless Chromium перестаёт звать idle-колбэки, а NuxtLink ждёт такой перед предзагрузкой. Без API Nuxt берёт таймер. */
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
