import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Browser, BrowserContext, Page } from 'playwright-core'

import { buildFixture, installFixture, listeningUrl, spawnServer } from '../sentry/helpers/app.ts'

/** Собранный портал. `isClosed` — тот же, но без `openPages`. */
export async function buildPortal(isClosed: boolean): Promise<string> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['@iconify-json', '@nuxt', 'better-auth', 'tailwindcss'],
  })
  await buildFixture(dir, isClosed ? { FIXTURE_CLOSED: '1' } : {})
  return dir
}

export interface Portal {
  url: string
  /** Что рисовал сервер: адрес и заголовки каждого запроса. */
  renders: () => Promise<{ url: string; headers: Record<string, string> }[]>
  /** Журнал сервера. */
  log: () => Promise<string>
  stop: () => Promise<void>
}

export async function startPortal(dir: string, env: Record<string, string> = {}): Promise<Portal> {
  const logs = await mkdtemp(join(tmpdir(), 'nuxt-stack-open-pages-'))
  const log = Bun.file(join(logs, 'server.log'))
  const server = spawnServer(dir, { SENTRY_DISABLED: '1', ...env }, log)
  const url = await listeningUrl(server)
  return {
    url,
    renders: async () => (await fetch(`${url}/api/renders`)).json(),
    log: () => log.text(),
    async stop() {
      server.kill()
      await server.exited
      await rm(logs, { recursive: true, force: true })
    },
  }
}

export interface Answer {
  status: number
  headers: Record<string, string>
  html: string
}

/** Ответ на запрос, каким его шлёт браузер, открывая страницу. */
export async function visit(url: string, init: RequestInit = {}): Promise<Answer> {
  const headers = new Headers({ accept: 'text/html,application/xhtml+xml,*/*;q=0.8' })
  for (const [name, value] of new Headers(init.headers)) headers.set(name, value)
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...init, headers })
  return { status: response.status, headers: Object.fromEntries(response.headers), html: await response.text() }
}

/* У каждой сборки свои имена файлов и номер, а больше отличаться нечему. */
const unbuilt = (text: string): string =>
  text
    .replaceAll(/\/_nuxt\/[\w.-]+\.(?<type>js|css)\b/gu, '/_nuxt/*.$<type>')
    .replaceAll(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gu, '*')

/* Данные оболочки с ошибкой: без `openPages` их никто не читал, а с ним их в ней нет. */
const DATA = /<script[^>]*id="__NUXT_DATA__"[^>]*>.*?<\/script>/su

/** Место, где страницы двух сборок расходятся; `undefined` — одинаковы. Сравнение двух таких строк в `expect` висело бы минутами. */
export function difference(now: Answer, before: Answer): string | undefined {
  const [own, other] = [unbuilt(now.html), unbuilt(before.status < 400 ? before.html : before.html.replace(DATA, ''))]
  if (own === other) return undefined
  let at = 0
  while (own[at] === other[at] && at < own.length) at += 1
  const from = Math.max(0, at - 60)
  return `сейчас …${own.slice(from, from + 200)}…\nбыло …${other.slice(from, from + 200)}…`
}

export const SESSION = 'my-app.session_token'

/** Последний код, ушедший на адрес. */
export const codeOf = async (url: string, email: string): Promise<string> =>
  (await fetch(`${url}/api/code?email=${encodeURIComponent(email)}`)).text()

/** Человек входит без браузера: cookie сессии. */
export async function signUp(url: string, email: string): Promise<string> {
  const post = (path: string, body: object) =>
    fetch(`${url}/api/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
  const response = await post('sign-in/email-otp', { email, otp: await codeOf(url, email) })
  const cookie = response.headers.getSetCookie().find((line) => line.startsWith(`${SESSION}=`))
  if (cookie === undefined) throw new Error(`вход не удался: ${response.status} ${await response.text()}`)
  return cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';'))
}

export interface Tab {
  page: Page
  /** Адреса документов, которые загрузила вкладка. */
  documents: string[]
  /** Запросы браузера без документов. */
  requests: string[]
  /** Ошибки страницы и жалобы в консоли. */
  problems: string[]
  /** Код приложения не едет, пока его не отпустят: столько на медленном телефоне и ждёт готовая форма. */
  holdApp: () => Promise<{ release: () => void }>
  open: (path: string) => Promise<void>
  /** Приложение запустилось. */
  started: () => Promise<unknown>
}

export async function openTab(
  browser: Browser,
  { url }: Portal,
  { session, storage = {} }: { session?: string; storage?: Record<string, string> } = {},
): Promise<Tab & { context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  if (session !== undefined) await context.addCookies([{ name: SESSION, value: session, url }])
  const page = await context.newPage()
  await page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
  }, storage)
  const documents: string[] = []
  const requests: string[] = []
  const problems: string[] = []
  page.on('request', (request) => {
    ;(request.isNavigationRequest() ? documents : requests).push(request.url().replace(url, ''))
  })
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource'))
      problems.push(message.text())
  })
  return {
    context,
    page,
    documents,
    requests,
    problems,
    async holdApp() {
      const gate = Promise.withResolvers<void>()
      await page.route(/\/_nuxt\/[^/]+\.js$/u, async (route) => {
        await gate.promise
        await route.continue()
      })
      return { release: gate.resolve }
    },
    async open(path) {
      await page.goto(url + path, { waitUntil: 'commit' })
    },
    started: () => page.waitForFunction('window.isMounted === true'),
  }
}
