/* ОКНО БРАУЗЕРА ПОД ОСМОТРОМ: свой вход, свои часы, а ответы сервера можно испортить. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Browser, BrowserContext, BrowserContextOptions, Page, Route } from '@playwright/test'

import type { Finding, PageApi } from './browser/api.ts'
import { axeCode, browserCode, call } from './page.ts'
import { stretch, type Stretch } from './stretch.ts'

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
export const DESK = { viewport: { width: 1280, height: 800 } }

/** Страница готова, когда столько времени ничего не ждёт. */
const CALM_MS = 500
/** Дольше страница не грузится: ждать её незачем, а заготовку на ней назовёт замер. */
const READY_MS = 8_000
const TICK_MS = 100

/** `refuse` — ответ 500, `drop` — обрыв, `hang` — молчание. */
export type Fault = 'refuse' | 'drop' | 'hang'

/** Что сервер отвечает вместо себя. С первого нажатия записям отказано и без `writes`: данные стенда целы, что ни нажми. */
export interface Faults {
  /** Чтения, кроме сессии; `path` — только это. */
  reads?: { how: Fault; path?: string }
  /** `slow` — отказ через полторы секунды: за это время нажимают второй раз. */
  writes?: 'refuse' | 'slow' | 'drop'
  /** Чтение сессии. */
  session?: 'refuse'
  /** Ответы настоящие, но растянутые. */
  data?: Stretch
}

export interface WindowOptions {
  origin: string
  /** Адреса, куда браузеру нельзя. */
  foreign: RegExp
  device: BrowserContextOptions
  /** Без входа окно гостя. */
  signIn?: ((context: BrowserContext) => Promise<unknown>) | undefined
  theme?: 'light' | 'dark'
  zone?: string
  /** Часы страницы подставные: минуту можно промотать. */
  hasClock?: boolean
  /** Клавиатура телефона подставная. */
  hasKeyboard?: boolean
}

export interface InspectWindow {
  page: Page
  /** Запросы к API с последнего открытия: `GET /api/orders?page=2`. */
  asked: string[]
  /** Ошибки страницы, отказы сервера и чужие адреса с последнего открытия. */
  complaints: { rule: string; text: string }[]
  faults: Faults
  open: (path: string, options?: { isReady?: boolean }) => Promise<void>
  /** Ждёт, пока страница встанет. */
  ready: () => Promise<void>
  /** Ни один запрос не ждёт ответа. */
  isQuiet: () => boolean
  /**
   * After a click: whether the address has changed. It waits while anything is loading, since the first way to a page loads its code too, and
   * gives up after half a second in which nothing does.
   */
  moved: (from: string) => Promise<boolean>
  call: <Name extends keyof PageApi>(
    name: Name,
    ...args: Parameters<PageApi[Name]>
  ) => Promise<Awaited<ReturnType<PageApi[Name]>>>
  /** Контраст и имена; у проекта без `axe-core` пусто. */
  axe: (inside?: string) => Promise<Finding[]>
  click: (place: { x: number; y: number }) => Promise<void>
  press: (key: string) => Promise<void>
  type: (text: string) => Promise<void>
  /** Проматывает часы страницы. */
  skip: (ms: number) => Promise<void>
  path: () => string
  close: () => Promise<void>
}

const REFUSAL = {
  status: 500,
  contentType: 'application/json',
  body: '{"error":true,"status":500,"message":"Internal Server Error"}',
}
const NO_SOURCE = /^Failed to load resource:/u
const isRead = (method: string): boolean => ['GET', 'HEAD', 'OPTIONS'].includes(method)

export async function openWindow(browser: Browser, options: WindowOptions): Promise<InspectWindow> {
  const { origin, foreign, device, signIn, theme = 'light', zone = 'Europe/Minsk', hasClock, hasKeyboard } = options
  const context = await browser.newContext({
    ...device,
    baseURL: origin,
    locale: 'ru-RU',
    timezoneId: zone,
    serviceWorkers: 'block',
  })
  await context.addInitScript(await browserCode())
  if (hasKeyboard) await context.addInitScript('nuxtStackInspect.fakeKeyboard()')
  await signIn?.(context)
  const page = await context.newPage()
  if (hasClock) await page.clock.install()

  const asked: InspectWindow['asked'] = []
  const complaints: InspectWindow['complaints'] = []
  const complain = (rule: string, text: string): void => {
    complaints.push({ rule, text: text.slice(0, 200) })
  }
  page.on('pageerror', (error) => complain('ошибка на странице', error.message))
  page.on('console', (message) => {
    /* Об отказе ресурса браузер пишет сам, а кто отказал, видно по ответу. */
    const isOwn = message.args().length > 0 || !NO_SOURCE.test(message.text())
    if (message.type() === 'error' && isOwn) complain('ошибка в консоли', message.text())
  })
  page.on('response', (response) => {
    const { pathname, origin: from } = new URL(response.url())
    if (from !== origin || response.status() < 400) return
    complain('сервер отказал', `${response.status()} ${response.request().method()} ${pathname}`)
  })

  /* Both the answers of the API and the code of the page. */
  const waiting = new Set<unknown>()
  page.on('request', (request) => void waiting.add(request))
  page.on('requestfinished', (request) => void waiting.delete(request))
  page.on('requestfailed', (request) => void waiting.delete(request))

  async function answer(route: Route, faults: Faults): Promise<void> {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    const method = request.method()
    const isSession = pathname.startsWith('/api/auth/')
    if (isSession && faults.session && pathname.endsWith('/get-session')) return route.fulfill(REFUSAL)
    asked.push(`${method} ${pathname}${search}`)
    if (!isRead(method) && faults.writes) {
      if (faults.writes === 'drop') return route.abort('internetdisconnected')
      if (faults.writes === 'slow') await delay(1_500)
      return route.fulfill(REFUSAL)
    }
    const { reads, data } = faults
    if (method !== 'GET' || isSession) return route.continue()
    if (reads && (reads.path === undefined || reads.path === pathname)) {
      if (reads.how === 'drop') return route.abort('connectionreset')
      if (reads.how === 'refuse') return route.fulfill(REFUSAL)
      return
    }
    if (data === undefined) return route.continue()
    /* The server hung up, or the window was closed before the answer came. */
    const response = await route.fetch().catch(() => undefined)
    if (response === undefined) return route.abort()
    /* Не JSON или пусто — как есть. */
    const body: unknown = await response.json().catch(() => undefined)
    await route.fulfill(body === undefined ? { response } : { response, json: stretch(body, data) })
  }

  async function ready(): Promise<void> {
    const deadline = Date.now() + READY_MS
    for (let calm = 0; calm < CALM_MS && Date.now() < deadline; calm += TICK_MS) {
      await delay(TICK_MS)
      const isCalm = waiting.size === 0 && (await call(page, 'isReady').catch(() => false))
      if (!isCalm) calm = -TICK_MS
    }
    await call(page, 'setTheme', theme)
    await call(page, 'finishAnimations')
  }

  const window: InspectWindow = {
    page,
    asked,
    complaints,
    faults: {},
    ready,
    isQuiet: () => waiting.size === 0,
    async moved(from) {
      const deadline = Date.now() + READY_MS
      for (let calm = 0; calm < CALM_MS && Date.now() < deadline; calm += TICK_MS) {
        await delay(TICK_MS)
        if (window.path() !== from) return true
        if (waiting.size > 0) calm = -TICK_MS
      }
      return false
    },
    async open(path, { isReady = true } = {}) {
      await page.goto('about:blank')
      waiting.clear()
      asked.length = 0
      complaints.length = 0
      /* Страница, чьи чтения молчат, событий загрузки не дождётся. */
      await page.goto(path, { waitUntil: 'commit' })
      if (isReady) await ready()
    },
    call: (name, ...args) => call(page, name, ...args),
    async axe(inside) {
      const code = await axeCode()
      if (code === undefined) return []
      if (!(await page.evaluate('Boolean(globalThis.axe)'))) await page.evaluate(code)
      /* Inside a `position: fixed` shell, and every Nuxt UI dashboard is one, axe counts all below the window as off the screen and says
         nothing about its colours. So for axe the window grows to the whole page. A resize closes an open list, so there it stays. */
      const size = page.viewportSize()
      const height = inside === undefined ? await call(page, 'fullHeight') : 0
      if (!size || height <= size.height) return call(page, 'axe', inside)
      await page.setViewportSize({ ...size, height })
      try {
        await call(page, 'finishAnimations')
        return await call(page, 'axe')
      } finally {
        await page.setViewportSize(size)
      }
    },
    click({ x, y }) {
      window.faults.writes ??= 'refuse'
      return page.mouse.click(x, y)
    },
    press(key) {
      window.faults.writes ??= 'refuse'
      return page.keyboard.press(key)
    },
    type(text) {
      window.faults.writes ??= 'refuse'
      return page.keyboard.type(text)
    },
    skip: (ms) => page.clock.fastForward(ms),
    path: () => {
      const { pathname, search } = new URL(page.url())
      return `${pathname}${search}`
    },
    close: () => context.close(),
  }
  await context.route(foreign, async (route) => {
    const { origin: from, pathname } = new URL(route.request().url())
    complain('чужой адрес', `${from}${pathname}`)
    await route.abort()
  })
  await context.route(new RegExp(`^${RegExp.escape(origin)}/api/`, 'u'), (route) => answer(route, window.faults))
  /* Отчёты об ошибках со стенда никуда не идут, а ждать их незачем. */
  await context.route('**/api/sentry-tunnel', (route) => route.fulfill({ status: 204 }))
  return window
}
