import { join } from 'node:path'

import type { Browser, Page } from 'playwright-core'

import { until } from '../../deploy-guard/helpers/app.ts'

declare global {
  /** Показывает и прячет вкладку; ставит `openTab`. */
  var setVisible: (visible: boolean) => void
}

/* Приложение в нескольких сборках за «балансировщиком», как в проде: поды выкатки и CDN с файлами всех сборок и `latest.json`. */

const FIXTURE = join(import.meta.dir, '../fixtures/app')
const NUXT = ['bun', '--bun', join(import.meta.dir, '../../../node_modules/nuxt/bin/nuxt.mjs')]
const BUILDS = ['a', 'b', 'optout', 'bare'] as const

export type Build = (typeof BUILDS)[number]

const outputOf = (build: Build): string => join(FIXTURE, '.output', build)

export async function buildAll(): Promise<void> {
  await Promise.all(
    BUILDS.map(async (build) => {
      const run = Bun.spawn([...NUXT, 'build'], {
        cwd: FIXTURE,
        env: { ...process.env, NODE_ENV: 'production', NUXT_TELEMETRY_DISABLED: '1', FIXTURE_BUILD: build },
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, code] = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
        run.exited,
      ])
      if (code !== 0) throw new Error(`сборка «${build}» не собралась:\n${stdout}\n${stderr}`)
    }),
  )
}

async function startPod(build: Build, env: Record<string, string>) {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const { port } = probe
  await probe.stop(true)
  const server = Bun.spawn(['bun', 'server/index.mjs'], {
    cwd: outputOf(build),
    env: { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), ...env },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  const url = `http://127.0.0.1:${String(port)}`
  await until(
    async () => (await fetch(`${url}/api/about`).catch(() => undefined))?.ok === true,
    `под «${build}» не ответил`,
    30_000,
  )
  return {
    url,
    async stop() {
      server.kill()
      await server.exited
    },
  }
}

interface FleetState {
  /** Поды, отвечающие на документы, файлы и API, по кругу. */
  documents: Build[]
  /** Поды, отвечающие на HEAD; не заданы — те же. */
  probes: Build[] | undefined
  /** Сборка, объявленная в `latest.json`. */
  latest: string
  /** Заголовок сборки в ответах на HEAD вместо настоящего: сборка, которой у фикстуры нет. */
  probedAs: string | undefined
  /** Сколько следующих `latest.json` ответить 503. */
  failures: number
  latestRequests: number
  probeRequests: number
  /** Запросы `/api/about`: их шлёт страница about. */
  aboutRequests: number
}

export interface Fleet extends FleetState {
  url: string
  cdnUrl: string
  /** Все поды и CDN — на эту сборку. */
  deploy: (build: 'a' | 'b') => void
  reset: () => void
  stop: () => Promise<void>
}

const fresh = (): FleetState => ({
  documents: ['a'],
  probes: undefined,
  latest: 'a',
  probedAs: undefined,
  failures: 0,
  latestRequests: 0,
  probeRequests: 0,
  aboutRequests: 0,
})

export async function startFleet({ withCdn }: { withCdn: boolean }): Promise<Fleet> {
  const state = fresh()
  const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }
  let turn = 0

  function latest(): Response {
    state.latestRequests += 1
    if (state.failures > 0) {
      state.failures -= 1
      return new Response('busy', { status: 503, headers: cors })
    }
    return Response.json({ id: `release-${state.latest}`, timestamp: 1 }, { headers: cors })
  }

  const cdn = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/_nuxt/builds/latest.json') return latest()
      const files = BUILDS.map((build) => Bun.file(join(outputOf(build), 'public', pathname)))
      const found = await Promise.all(files.map((file) => file.exists()))
      const file = files[found.indexOf(true)]
      return file === undefined
        ? new Response('AccessDenied', { status: 403, headers: cors })
        : new Response(file, { headers: cors })
    },
  })
  const cdnUrl = `http://127.0.0.1:${String(cdn.port)}`
  const env: Record<string, string> = withCdn ? { NUXT_APP_CDN_URL: cdnUrl } : {}
  const [a, b, optout, bare] = await Promise.all(BUILDS.map((build) => startPod(build, env)))
  const pods = { a: a!, b: b!, optout: optout!, bare: bare! }

  const front = Bun.serve({
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/_nuxt/builds/latest.json') return latest()
      if (url.pathname === '/api/about') state.aboutRequests += 1
      await Bun.sleep(Number(url.searchParams.get('delay') ?? 0))
      const isProbe = request.method === 'HEAD'
      if (isProbe) state.probeRequests += 1
      const serving = (isProbe ? state.probes : undefined) ?? state.documents
      const build = serving[turn++ % serving.length]!
      const response = await fetch(`${pods[build].url}${url.pathname}${url.search}`, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        redirect: 'manual',
      })
      const headers = new Headers(response.headers)
      /* Тело `fetch` уже распаковал. */
      headers.delete('content-encoding')
      headers.delete('content-length')
      if (isProbe && state.probedAs !== undefined) headers.set('x-app-build-id', state.probedAs)
      return new Response(response.body, { status: response.status, headers })
    },
  })

  return Object.assign(state, {
    url: `http://127.0.0.1:${String(front.port)}`,
    cdnUrl,
    deploy(build: 'a' | 'b') {
      state.documents = [build]
      state.latest = build
    },
    reset() {
      Object.assign(state, fresh())
    },
    async stop() {
      await Promise.all([front.stop(true), cdn.stop(true), ...Object.values(pods).map((pod) => pod.stop())])
    },
  })
}

export interface Flags {
  silent?: boolean
  noCanReload?: boolean
  isSaving?: boolean
  appGuard?: boolean
  /** Браузер, где `sessionStorage` бросает: встроенные и приватные режимы. */
  noStorage?: boolean
  /** Chromium 93–102: старше 93 не работает сама Nuxt (ей нужны `.at` и `Object.hasOwn`). */
  oldBrowser?: boolean
  /** Вкладка открыта в фоне, пока тест не позовёт `show()`. */
  hidden?: boolean
}

export interface Tab {
  page: Page
  /** Адреса загруженных документов по порядку, без origin. */
  documents: string[]
  /** Что сообщила фикстура за всю жизнь вкладки. */
  reports: string[]
  /** Виды диалогов, которые браузер показал человеку. */
  dialogs: string[]
  /** Чем человек отвечает на следующие диалоги. */
  accept: boolean
  count: (report: string) => number
  see: (id: string) => Promise<void>
  click: (name: string) => Promise<void>
  show: (visible: boolean) => Promise<void>
  /** Прошло столько времени в видимой вкладке. */
  pass: (ms: number) => Promise<void>
  path: () => string
}

export async function openTab(browser: Browser, fleet: Fleet, path = '/', flags: Flags = {}): Promise<Tab> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const documents: string[] = []
  const reports: string[] = []
  const dialogs: string[] = []
  await page.exposeFunction('fixtureReport', (event: string) => {
    reports.push(event)
  })
  /* Поддельные часы — раньше своего скрипта: они заново заводят `AbortSignal.timeout`, и удалённый им вернулся бы. */
  await page.clock.install()
  await page.addInitScript((given) => {
    Object.assign(globalThis, { fixtureFlags: given, requestIdleCallback: undefined })
    if (given.oldBrowser) {
      Reflect.deleteProperty(AbortSignal, 'timeout')
      Reflect.deleteProperty(globalThis, 'structuredClone')
    }
    if (given.noStorage) {
      Object.defineProperty(globalThis, 'sessionStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError')
        },
      })
    }
    let state = given.hidden ? 'hidden' : 'visible'
    Object.defineProperty(document, 'visibilityState', { get: () => state })
    Object.assign(globalThis, {
      setVisible(visible: boolean) {
        state = visible ? 'visible' : 'hidden'
        document.dispatchEvent(new Event('visibilitychange'))
      },
    })
  }, flags)
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.push(request.url().replace(fleet.url, ''))
    }
  })

  const tab: Tab = {
    page,
    documents,
    reports,
    dialogs,
    accept: true,
    count: (report) => reports.filter((event) => event === report).length,
    see: (id) => page.getByTestId(id).waitFor(),
    click: (name) => page.getByRole('button', { name, exact: true }).click(),
    show: (visible) => page.evaluate((value) => setVisible(value), visible),
    pass: (ms) => page.clock.runFor(ms),
    path: () => page.url().replace(fleet.url, ''),
  }
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type())
    void (tab.accept ? dialog.accept() : dialog.dismiss())
  })
  await page.goto(fleet.url + path)
  await page.getByTestId('release').waitFor()
  return tab
}

/* Дать браузеру разобрать ответы и сделать то, чего он делать не должен: отсутствие события нечем дождаться, а часы страницы на сеть не
   действуют. */
export const settle = (): Promise<void> => Bun.sleep(200)

/** Минутный опрос прошёл и поды спрошены: дальше вкладке решать самой. Часы страницы двигают и `AbortSignal.timeout`: уведя их на 5 с
 *  дальше тика, тест оборвал бы его запросы. */
export async function poll(tab: Tab, fleet: Fleet, { probes = true } = {}): Promise<void> {
  const asked = fleet.latestRequests
  const probed = fleet.probeRequests
  await tab.pass(60_000)
  await until(
    () => fleet.latestRequests > asked && (!probes || fleet.probeRequests >= probed + 4),
    'вкладка не проверила сборку',
  )
  await settle()
}
