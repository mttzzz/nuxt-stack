import { join } from 'node:path'

import type { Browser, Page } from 'playwright-core'

import { until } from '../../deploy-guard/helpers/app.ts'
import { listeningUrl } from '../../sentry/helpers/app.ts'

declare global {
  /** Shows and hides the tab; set by `openTab`. */
  var setVisible: (visible: boolean) => void
}

/* An app in several builds behind a "load balancer", as in prod: rollout pods and a CDN with the files of all builds and `latest.json`. */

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
  const server = Bun.spawn(['bun', 'server/index.mjs'], {
    cwd: outputOf(build),
    env: { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0', ...env },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const url = await listeningUrl(server)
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
  /** Pods that serve documents, files and API, round-robin. */
  documents: Build[]
  /** Pods that respond to HEAD; if not set, the same ones. */
  probes: Build[] | undefined
  /** The build announced in `latest.json`. */
  latest: string
  /** Build header in HEAD responses instead of the real one: a build the fixture does not have. */
  probedAs: string | undefined
  /** How many of the next `latest.json` requests to answer with 503. */
  failures: number
  latestRequests: number
  probeRequests: number
  /** `/api/about` requests: the about page sends them. */
  aboutRequests: number
}

export interface Fleet extends FleetState {
  url: string
  cdnUrl: string
  /** All pods and the CDN switch to this build. */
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
      /* `fetch` has already decompressed the body. */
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
  /** A browser where `sessionStorage` throws: embedded and private modes. */
  noStorage?: boolean
  /** Chromium 93–102: Nuxt itself does not work on versions older than 93 (it needs `.at` and `Object.hasOwn`). */
  oldBrowser?: boolean
  /** The tab stays in the background until the test calls `show()`. */
  hidden?: boolean
}

export interface Tab {
  page: Page
  /** URLs of the loaded documents in order, without origin. */
  documents: string[]
  /** What the fixture reported over the whole life of the tab. */
  reports: string[]
  /** Types of dialogs the browser showed to the user. */
  dialogs: string[]
  /** How the user answers the next dialogs. */
  accept: boolean
  count: (report: string) => number
  see: (id: string) => Promise<void>
  click: (name: string) => Promise<void>
  show: (visible: boolean) => Promise<void>
  /** This much time has passed in a visible tab. */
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
  /* The fake clock goes before our own script: it redefines `AbortSignal.timeout`, and one we deleted would come back. */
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

/* Let the browser parse the responses and do what it must not: there is nothing to await the absence
   of an event with, and the page clock does not affect the network. */
export const settle = (): Promise<void> => Bun.sleep(200)

/** The one-minute poll has passed and the pods have been queried: from here the tab decides by itself. The page clock also drives
 *  `AbortSignal.timeout`: by moving it 5 s past the tick, the test would abort its requests. */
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
