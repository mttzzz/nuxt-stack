/* BROWSER WINDOW UNDER INSPECTION: its own sign-in, its own clock, and server responses can be broken. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Browser, BrowserContext, BrowserContextOptions, Page, Route, WebSocket } from '@playwright/test'

import { type Days, daysOf } from '../../realtime/days.ts'
import { type Circle, circleOf, REREAD_HEADER } from '../../realtime/protocol.ts'
import type { Finding, PageApi } from './browser/api.ts'
import { axeCode, browserCode, call } from './page.ts'
import type { Photograph } from './pictures.ts'
import { stretch, type Stretch } from './stretch.ts'

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
export const DESK = { viewport: { width: 1280, height: 800 } }

/** A page is ready when it has been waiting for nothing for this long. */
const CALM_MS = 500
/** A page is given no longer than this to load: no point waiting for it, and the measurement will name the placeholder on it. */
const READY_MS = 8_000
const TICK_MS = 100

/** `refuse` is a 500 response, `drop` a broken connection, `hang` silence. */
export type Fault = 'refuse' | 'drop' | 'hang'

/** What the server answers instead of its own response. A step sets and drops these as it likes: what was pressed stays refused by
 * `hold`, whatever is here. */
export interface Faults {
  /** Reads other than the session; `path`: only this one. */
  reads?: { how: Fault; path?: string }
  /** `slow` is a refusal after one and a half seconds: within that time a second click is made. */
  writes?: 'refuse' | 'slow' | 'drop'
  /** Session read. */
  session?: 'refuse'
  /** Real responses, but stretched. */
  data?: Stretch
}

export interface WindowOptions {
  origin: string
  /** Addresses the browser must not visit. */
  foreign: RegExp
  device: BrowserContextOptions
  /** The session of a sign-in, from `sessionOf`; without it, a guest window. */
  session?: Session
  /** Takes pictures of what the window measures. */
  photograph?: Photograph | undefined
  theme?: 'light' | 'dark'
  zone?: string
  /** The page clock is fake: a minute can be fast-forwarded. */
  hasClock?: boolean
  /** The phone keyboard is fake. */
  hasKeyboard?: boolean
  /** Connects to the live messages of the stand. Without it a change made for one page would read all the others again. */
  isLive?: boolean
}

/** The person's circles have changed, or his connections are closed: the server says it before either, `realtime.move` and `realtime.end`. */
export const RENEWED = '@pass'
/** The connection was closed because of that. The tab comes back with a new pass and has no history of what was told meanwhile. */
export const CLOSED = '@closed'

/** What a live window has heard of: a table, which of its rows and of which days, and through which circle. */
export interface Heard {
  /** Or a word of the package, or one of the two above. */
  word: string
  circle: Circle
  ids: readonly string[] | undefined
  days?: Days | undefined
  /** Its place in the order of what the window has heard and what it has asked for because of that. */
  at: number
}

export interface InspectWindow {
  page: Page
  /** API requests since the last open: `GET /api/orders?page=2`. */
  asked: string[]
  /** Page errors, server refusals and foreign addresses since the last open. */
  complaints: { rule: string; text: string }[]
  faults: Faults
  /** Messages about tables since the connection. */
  heard: Heard[]
  /** The circles the server has joined the window to. */
  circles: ReadonlySet<Circle>
  /** Reads a message has caused: the tab marks them so. A read for any other reason is not here. */
  caused: { url: string; at: number }[]
  /** The connection to the live messages is there. */
  isConnected: () => boolean
  /**
   * From now on writes are refused, even without `faults.writes`, until the next `open`: a button may write long after it was pressed.
   * `click`, `press` and `type` call it; whoever presses something in another way calls it first.
   */
  hold: () => void
  /** As `ready`; with `isReady: false` it waits for nothing and answers `false`. */
  open: (path: string, options?: { isReady?: boolean }) => Promise<boolean>
  /** Waits until the page settles; `false`: it has not in the time a page is given. */
  ready: () => Promise<boolean>
  /** No request is waiting for a response. */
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
  /** Contrast and names; empty for a project without `axe-core`. */
  axe: (inside?: string) => Promise<Finding[]>
  click: (place: { x: number; y: number }) => Promise<void>
  press: (key: string) => Promise<void>
  type: (text: string) => Promise<void>
  /** Fast-forwards the page clock. */
  skip: (ms: number) => Promise<void>
  path: () => string
  /** Of the window. */
  size: () => Promise<{ width: number; height: number }>
  close: () => Promise<void>
}

/* A line of the protocol of Centrifugo. */
interface ServerFrame {
  connect?: { subs?: Record<string, { publications?: Publication[] }> }
  push?: { channel?: string; pub?: Publication }
}
interface Publication {
  data?: { t?: string; d?: { ids?: string[]; days?: unknown; at?: unknown } }
}

/** The answer to a request the walk does not let through. */
export const REFUSAL = {
  status: 500,
  contentType: 'application/json',
  body: '{"error":true,"status":500,"message":"Internal Server Error"}',
}
const PASS = '/api/realtime/token'
const NO_SOURCE = /^Failed to load resource:/u
const isRead = (method: string): boolean => ['GET', 'HEAD', 'OPTIONS'].includes(method)
/** What of the page code returns findings with an element on the page. */
export const FINDS: ReadonlySet<keyof PageApi> = new Set<keyof PageApi>([
  'measure',
  'stickies',
  'toastBand',
  'unstill',
  'underEdges',
  'uninvited',
  'typing',
  'verdictOnHint',
])

const contextOptions = (origin: string, zone = 'Europe/Minsk'): BrowserContextOptions => ({
  baseURL: origin,
  locale: 'ru-RU',
  timezoneId: zone,
  serviceWorkers: 'block',
})

/** What a sign-in leaves in a context: its cookies and `localStorage`. */
export type Session = BrowserContextOptions['storageState']

/** Signs in once, in a context of its own, and gives the session it left: what the windows of one role share. */
export async function sessionOf(
  browser: Browser,
  origin: string,
  signIn: (context: BrowserContext) => Promise<unknown>,
): Promise<Session> {
  const context = await browser.newContext(contextOptions(origin))
  try {
    await signIn(context)
    return await context.storageState()
  } finally {
    await context.close()
  }
}

const pathnameOf = (address: string): string => address.split(/[?#]/u)[0]!

/** A page writes its own defaults into its address: whether the window has left it, the path alone tells. */
export const isAt = (window: Pick<InspectWindow, 'path'>, path: string): boolean =>
  pathnameOf(window.path()) === pathnameOf(path)

export async function openWindow(browser: Browser, options: WindowOptions): Promise<InspectWindow> {
  const { origin, foreign, device, session, photograph, theme = 'light', zone, hasClock, hasKeyboard, isLive } = options
  const context = await browser.newContext({
    ...device,
    ...contextOptions(origin, zone),
    ...(session !== undefined && { storageState: session }),
  })
  await context.addInitScript(await browserCode())
  if (hasKeyboard) await context.addInitScript('nuxtStackInspect.fakeKeyboard()')
  const page = await context.newPage()
  if (hasClock) await page.clock.install()

  const asked: InspectWindow['asked'] = []
  const complaints: InspectWindow['complaints'] = []
  const complain = (rule: string, text: string): void => {
    complaints.push({ rule, text: text.slice(0, 200) })
  }
  page.on('pageerror', (error) => complain('ошибка на странице', error.message))
  page.on('console', (message) => {
    /* The browser reports a resource failure on its own, and the response shows who refused. */
    const isOwn = message.args().length > 0 || !NO_SOURCE.test(message.text())
    if (message.type() === 'error' && isOwn) complain('ошибка в консоли', message.text())
  })
  const unmarked = new Set<string>()
  function hearRefusal(body: { message?: unknown; code?: unknown; data?: { code?: unknown } | null } | null): void {
    const text = body?.message
    /* The mark of `createAppError`, or that of Better Auth. */
    const isMarked = [body?.data?.code, body?.code].some((code) => typeof code === 'string')
    if (typeof text === 'string' && text.length > 3 && !isMarked) unmarked.add(text)
  }
  page.on('response', (response) => {
    const { pathname, origin: from } = new URL(response.url())
    if (from !== origin || response.status() < 400) return
    complain('сервер отказал', `${response.status()} ${response.request().method()} ${pathname}`)
    void response.json().then(hearRefusal, () => {})
  })

  const heard: Heard[] = []
  const circles = new Set<Circle>()
  const caused: InspectWindow['caused'] = []
  let order = 0
  /** The socket that is connected. The browser says nothing of the one that goes with its page. */
  let connected: WebSocket | undefined
  let isRenewed = false
  function hear(channel: string, { data }: Publication): void {
    const circle = circleOf(channel)
    if (data?.t === undefined || circle === undefined) return
    if (data.t === RENEWED) isRenewed = true
    heard.push({ word: data.t, circle, ids: data.d?.ids, days: data.d && daysOf(data.d), at: (order += 1) })
  }
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.endsWith('/connection/websocket')) return
    socket.on('framereceived', ({ payload }) => {
      for (const line of String(payload).split('\n')) {
        const { connect, push }: ServerFrame = JSON.parse(line)
        if (connect) {
          connected = socket
          isRenewed = false
          circles.clear()
          for (const [channel, { publications = [] }] of Object.entries(connect.subs ?? {})) {
            const joined = circleOf(channel)
            if (joined !== undefined) circles.add(joined)
            /* Told while the connection was down. */
            for (const each of publications) hear(channel, each)
          }
        }
        if (push?.pub) hear(push.channel ?? '', push.pub)
      }
    })
    socket.on('close', () => {
      if (connected !== socket) return
      if (isRenewed) heard.push({ word: CLOSED, circle: 'all', ids: undefined, at: (order += 1) })
      connected = undefined
    })
  })

  /* Both the answers of the API and the code of the page. */
  const waiting = new Set<unknown>()
  page.on('request', (request) => {
    /* A stream of events never ends. */
    if (request.resourceType() !== 'eventsource') waiting.add(request)
    if (request.headers()[REREAD_HEADER] !== undefined) caused.push({ url: request.url(), at: (order += 1) })
  })
  page.on('requestfinished', (request) => void waiting.delete(request))
  page.on('requestfailed', (request) => void waiting.delete(request))

  let isHeld = false
  async function answer(route: Route, faults: Faults): Promise<void> {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    const method = request.method()
    const isSession = pathname.startsWith('/api/auth/')
    if (isSession && faults.session && pathname.endsWith('/get-session')) return route.fulfill(REFUSAL)
    /* Not a read of the page: nobody waits for it, and a portal without a gate answers so. */
    if (pathname === PASS) return isLive ? route.continue() : route.fulfill({ status: 204 })
    asked.push(`${method} ${pathname}${search}`)
    if (!isRead(method) && (faults.writes || isHeld)) {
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
    /* Not JSON or empty: left as is. */
    const body: unknown = await response.json().catch(() => undefined)
    await route.fulfill(body === undefined ? { response } : { response, json: stretch(body, data) })
  }

  async function ready(): Promise<boolean> {
    const deadline = Date.now() + READY_MS
    let calm = 0
    for (; calm < CALM_MS && Date.now() < deadline; calm += TICK_MS) {
      await delay(TICK_MS)
      const isCalm = waiting.size === 0 && (await call(page, 'isReady').catch(() => false))
      if (!isCalm) calm = -TICK_MS
    }
    await call(page, 'setTheme', theme)
    await call(page, 'finishAnimations')
    return calm >= CALM_MS
  }

  /* Pictures of what has just been found, while it is still on the screen; a picture never fails a step. */
  async function picture(found: Finding | Finding[] | undefined): Promise<void> {
    if (photograph && found) await photograph(page, [found].flat()).catch(() => {})
  }

  const window: InspectWindow = {
    page,
    asked,
    complaints,
    faults: {},
    heard,
    circles,
    caused,
    isConnected: () => connected !== undefined,
    ready,
    hold: () => {
      isHeld = true
    },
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
      /* A window the page has opened would go on writing after it. */
      for (const other of context.pages()) if (other !== page) await other.close()
      await page.goto('about:blank')
      /* What was pressed is gone with its timers. The next page writes until something on it is pressed. */
      isHeld = false
      connected = undefined
      waiting.clear()
      asked.length = 0
      complaints.length = 0
      /* A page whose reads never answer will never get its load events. */
      await page.goto(path, { waitUntil: 'commit' })
      return isReady ? ready() : false
    },
    call: async <Name extends keyof PageApi>(
      name: Name,
      ...args: Parameters<PageApi[Name]>
    ): Promise<Awaited<ReturnType<PageApi[Name]>>> => {
      const given = (name === 'measure' ? [args[0], [...unmarked]] : args) as typeof args
      const result = await call(page, name, ...given)
      if (FINDS.has(name)) await picture(result as Finding | Finding[] | undefined)
      return result
    },
    async axe(inside) {
      const code = await axeCode()
      if (code === undefined) return []
      if (!(await page.evaluate('Boolean(globalThis.axe)'))) await page.evaluate(code)
      /* Inside a `position: fixed` shell, and every Nuxt UI dashboard is one, axe counts all below the window as off the screen and says
         nothing about its colours. So for axe the window grows to the whole page. A resize closes an open list, so there it stays. */
      const size = page.viewportSize()
      const height = inside === undefined ? await call(page, 'fullHeight') : 0
      let found: Finding[]
      if (!size || height <= size.height) found = await call(page, 'axe', inside)
      else {
        await page.setViewportSize({ ...size, height })
        try {
          await call(page, 'finishAnimations')
          found = await call(page, 'axe')
        } finally {
          await page.setViewportSize(size)
        }
      }
      await picture(found)
      return found
    },
    click({ x, y }) {
      window.hold()
      return page.mouse.click(x, y)
    },
    press(key) {
      window.hold()
      return page.keyboard.press(key)
    },
    type(text) {
      window.hold()
      return page.keyboard.type(text)
    },
    skip: (ms) => page.clock.fastForward(ms),
    path: () => {
      const { pathname, search } = new URL(page.url())
      return `${pathname}${search}`
    },
    size: async () => page.viewportSize()!,
    close: () => context.close(),
  }
  await context.route(foreign, async (route) => {
    const { origin: from, pathname } = new URL(route.request().url())
    complain('чужой адрес', `${from}${pathname}`)
    await route.abort()
  })
  await context.route(new RegExp(`^${RegExp.escape(origin)}/api/`, 'u'), (route) => answer(route, window.faults))
  /* Error reports from the test stand go nowhere, and there is no reason to wait for them. */
  await context.route('**/api/sentry-tunnel', (route) => route.fulfill({ status: 204 }))
  return window
}
