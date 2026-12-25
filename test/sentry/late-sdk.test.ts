import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, Page, Request, Route } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { eventsOf, type FakeSentry, type SentryEvent, startFakeSentry } from './helpers/fake-sentry.ts'
import { flushSdk, play, sdkReady } from './helpers/tab.ts'

/* The Sentry SDK arrives after the first screen. What the page loads before startup, which of the things
   that happened before the SDK arrived get to Sentry through it, and what is sent without it: the page was
   closed, the SDK file did not arrive. */

setDefaultTimeout(60_000)

let sentry: FakeSentry
let dir: string
let server: ReturnType<typeof spawnServer>
/** Sits in front of the server and records what each tab sent. */
let front: Bun.Server<undefined>
const sent: { host: string; envelope: string }[] = []
/** The SDK file. */
let sdkFile: string

beforeAll(async () => {
  sentry = startFakeSentry()
  dir = await installFixture()
  await buildFixture(dir, {
    FIXTURE_DSN: sentry.dsn,
    SENTRY_RELEASE: 'release-1',
    /* With source maps: they show which modules each file is built from. */
    SENTRY_AUTH_TOKEN: 'sntrys_test',
    SENTRY_URL: sentry.url,
    SENTRY_DEFERRED_UPLOAD_FILE: join(dir, 'upload/sentry.json'),
  })
  server = spawnServer(dir, {})
  const origin = await listeningUrl(server)
  front = Bun.serve({
    port: 0,
    async fetch(request) {
      const { hostname, pathname, search } = new URL(request.url)
      const body = request.method === 'POST' ? await request.text() : undefined
      if (pathname === '/api/sentry-tunnel') sent.push({ host: hostname, envelope: body! })
      return await fetch(origin + pathname + search, { method: request.method, headers: request.headers, body })
    },
  })
  sdkFile = await fileWith((source) => source.endsWith('nuxt-stack/src/sentry/runtime/sdk.client.ts'))
}, 300_000)
afterAll(async () => {
  server?.kill()
  await Promise.all([front?.stop(true), server?.exited, sentry?.stop(), dir && removeFixture(dir)])
})

/** The modules the file is built from. */
async function sourcesOf(file: string): Promise<string[]> {
  const map = Bun.file(join(dir, '.nuxt/dist/client/_nuxt', `${file}.map`))
  return (await map.exists()) ? (await map.json()).sources : []
}

/** The build file that contains the module: the names change from build to build. */
async function fileWith(isWanted: (source: string) => boolean): Promise<string> {
  for await (const file of new Bun.Glob('*.js').scan(join(dir, '.output/public/_nuxt'))) {
    if ((await sourcesOf(file)).some(isWanted)) return file
  }
  throw new Error('в сборке нет такого модуля')
}

/** Everything the page loads before start: what the markup names and what those files import themselves. */
async function filesBeforeStart(html: string): Promise<string[]> {
  const tags = html.match(/<(?:script|link)\b[^>]*>/gu) ?? []
  const named = tags.filter((tag) => /rel="modulepreload"|type="module"/u.test(tag))
  const files = new Set(named.flatMap((tag) => /_nuxt\/(?<file>[^"]+\.js)"/u.exec(tag)?.groups?.file ?? []))
  const scanner = new Bun.Transpiler({ loader: 'js' })
  for (const file of files) {
    const imports = scanner.scanImports(await Bun.file(join(dir, '.output/public/_nuxt', file)).text())
    for (const { kind, path } of imports) {
      if (kind === 'import-statement' && path.startsWith('./')) files.add(path.slice(2))
    }
  }
  return [...files]
}

test('до старта страница не грузит ни строки из @sentry, и разметка файла SDK не упоминает', async () => {
  const html = await (await fetch(front.url)).text()
  const sources = (await Promise.all((await filesBeforeStart(html)).map(sourcesOf))).flat()

  expect(sources.some((source) => source.endsWith('nuxt-stack/src/sentry/runtime/plugin.client.ts'))).toBe(true)
  expect(sources.filter((source) => source.includes('/@sentry/'))).toEqual([])
  expect(html).not.toContain(sdkFile)
})

let opened = 0

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser?.close())

  type SdkFile = 'free' | 'held' | ((route: Route) => Promise<void>)
  interface TabOptions {
    /** The SDK file: available, arrives after `release()`, or comes with the test's response. */
    sdk?: SdkFile
    path?: string
    host?: string
    before?: (page: Page) => unknown
  }
  const LOST: SdkFile = (route) => route.abort('connectionreset')

  /** A tab on its own loopback address: a closed one still sends, and its envelopes must not be mixed up with
   *  others. Such an address is not in the list of test stands, so browser Sentry works on it. */
  async function openTab({ sdk = 'free', path = '/', host = `127.0.1.${(opened += 1)}`, before }: TabOptions = {}) {
    const context = await browser.newContext()
    const page = await context.newPage()
    const requests: Request[] = []
    const documents: string[] = []
    const printed: string[] = []
    /* What the deploy guard, Nuxt and the project would see: chunk failure events and guard outcomes. */
    const failures: string[] = []
    const { promise: released, resolve: release } = Promise.withResolvers<void>()
    page.on('console', (message) => printed.push(message.text()))
    page.on('request', (request) => {
      if (request.url().endsWith(sdkFile)) requests.push(request)
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url())
    })
    await page.exposeFunction('reportFailure', (text: string) => failures.push(text))
    await page.addInitScript(() => {
      const report = Reflect.get(window, 'reportFailure') as (text: string) => void
      window.addEventListener('vite:preloadError', () => report('vite:preloadError'))
      window.addEventListener('app:chunk-reload-blocked', (event) => report((event as CustomEvent).detail.reason))
    })
    if (sdk !== 'free') {
      await page.route(`**/${sdkFile}`, async (route) => {
        if (typeof sdk === 'function') return await sdk(route)
        await released
        await route.continue()
      })
    }
    await before?.(page)
    await page.goto(`http://${host}:${front.port}${path}`)
    await page.getByRole('button').waitFor()

    /* Without the tab's own host: events of different tabs are compared with each other. */
    const envelopes = () =>
      sent.flatMap((item) => (item.host === host ? item.envelope.replaceAll(host, 'app.example.com') : []))
    const own = () => envelopes().flatMap(eventsOf)
    return {
      page,
      requests,
      documents,
      printed,
      failures,
      release,
      envelopes,
      /** Session marks for Release Health. */
      marks: () => envelopes().filter((envelope) => envelope.includes('"type":"session"')),
      /** The tab's time, as in events. */
      now: (): Promise<number> => page.evaluate(() => Date.now() / 1000),
      /** Wait for `count` events from the tab and a bit longer: extra ones must have time to show themselves. */
      async events(count: number, settleMs = 400): Promise<SentryEvent[]> {
        for (let attempt = 0; own().length < count && attempt < 1200; attempt += 1) await Bun.sleep(25)
        await Bun.sleep(settleMs)
        return own()
      },
      close: () => context.close(),
    }
  }

  const titlesOf = (events: SentryEvent[]) =>
    events.map(({ message, exception }) => exception?.values.at(-1)?.value ?? message ?? '').toSorted()
  const isWithoutSdk = ({ sdk }: SentryEvent): boolean => sdk?.name === 'nuxt-stack.early-beacon'

  /** A tab that never becomes idle. */
  const neverIdle = (page: Page) => page.addInitScript(() => Object.assign(window, { requestIdleCallback: () => 0 }))

  /** The tab was minimized. The page is not told about its return. */
  const hide = (page: Page) =>
    page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      Reflect.deleteProperty(document, 'visibilityState')
    })

  describe('когда грузится SDK', () => {
    test('после монтирования, один раз, и отправляет одну отметку сеанса', async () => {
      const tab = await openTab()
      await sdkReady(tab.page)
      const [mounted, requested] = await tab.page.evaluate(
        (file) => [
          performance.getEntriesByName('mounted')[0]!.startTime,
          performance.getEntriesByType('resource').find(({ name }) => name.endsWith(file))!.startTime,
        ],
        sdkFile,
      )
      await flushSdk(tab.page)
      await tab.page.goto('about:blank')
      await tab.events(0)
      await tab.close()

      expect(requested).toBeGreaterThan(mounted)
      expect(tab.requests).toHaveLength(1)
      expect(tab.marks()).toHaveLength(1)
      /* The SDK would warn in the console on every page that the application is already mounted. */
      expect(tab.printed).toEqual([])
    })

    test.each<[string, () => void]>([
      [
        'вкладка всё не освобождается',
        () => {
          const requestIdleCallback = (run: () => void, options?: { timeout?: number }) =>
            setTimeout(run, options?.timeout ?? 2 ** 30)
          Object.assign(window, { requestIdleCallback })
        },
      ],
      ['браузер о простое не говорит', () => Reflect.deleteProperty(window, 'requestIdleCallback')],
    ])('%s → ждёт не дольше срока', async (_name, script) => {
      const tab = await openTab({ before: (page) => page.addInitScript(script) })
      await sdkReady(tab.page)
      await tab.close()

      expect(tab.requests).toHaveLength(1)
    })

    test('ошибка → сразу, не дожидаясь простоя', async () => {
      const tab = await openTab({ sdk: 'held', before: neverIdle })
      await Bun.sleep(300)
      const idle = tab.requests.length
      const requested = tab.page.waitForRequest(`**/${sdkFile}`, { timeout: 5000 })
      await play(tab.page, 'rejected')
      await requested
      await tab.close()

      expect(idle).toBe(0)
    })

    test('шум его не торопит и места настоящих ошибок не занимает', async () => {
      const tab = await openTab({ sdk: 'held', before: neverIdle })
      await tab.page.route('**/unreachable', (route) => route.abort())
      for (let round = 0; round < 15; round += 1) await play(tab.page, 'noise')
      await play(tab.page, 'refused')
      await Bun.sleep(300)
      const requested = tab.requests.length
      await play(tab.page, 'rejected')
      tab.release()
      await sdkReady(tab.page)
      await flushSdk(tab.page)
      const events = await tab.events(1)
      await tab.close()

      expect(requested).toBe(0)
      expect(titlesOf(events)).toEqual(['rejected boom'])
    })
  })

  describe('случившееся раньше SDK', () => {
    const SCENARIOS = [
      'uncaught',
      'uncaught-text',
      'rejected',
      'rejected-text',
      'rejected-object',
      'hook',
      'logged',
      'logged-error',
      'console',
      'console-error',
      'console-fields',
    ]
    const COUNT = SCENARIOS.length + 1
    const ODD = ['rejected-event', 'rejected-response']

    async function playAll(page: Page): Promise<void> {
      for (const scenario of SCENARIOS) await play(page, scenario)
      /* The handler's error goes through the `vue:error` hook. */
      await page.getByRole('button').click()
    }

    /** Everything that puts an event into an issue and that it is found by. Arrival order does not matter. */
    function gistOf(events: SentryEvent[]) {
      const gists = events.map(({ message, level, logger, tags, release, exception, threads }) => {
        const title = exception?.values.map(({ type, value }) => `${type}: ${value}`) ?? message
        const { type: how, handled, synthetic = false } = exception?.values.at(-1)?.mechanism ?? {}
        const trace = exception?.values.at(-1)?.stacktrace ?? threads?.values[0]?.stacktrace
        /* Build frames only: below them is the test's own `eval`, above them, for a console line, the SDK. */
        const frames = trace?.frames?.filter(
          (frame) =>
            frame.filename?.includes('/_nuxt/') && !frame.filename.endsWith(sdkFile) && frame.function !== 'eval',
        )
        const stack = frames?.map((frame) => `${frame.function} ${frame.filename}:${frame.lineno}:${frame.colno}`)
        return { title, level, logger, tags, release, how, handled, synthetic, stack }
      })
      return gists.toSorted((left, right) => (JSON.stringify(left) < JSON.stringify(right) ? -1 : 1))
    }

    /** Reference: the same things caught by the SDK itself. */
    let caughtBySdk: SentryEvent[]
    beforeAll(async () => {
      const tab = await openTab()
      await sdkReady(tab.page)
      await playAll(tab.page)
      await flushSdk(tab.page)
      caughtBySdk = await tab.events(COUNT)
      await tab.close()
    })
    test('эталон полон', () => {
      expect(caughtBySdk).toHaveLength(COUNT)
      expect(caughtBySdk.filter(isWithoutSdk)).toEqual([])
    })

    test('уходит через SDK, когда он пришёл: по разу, с тем же содержимым и своим временем', async () => {
      const tab = await openTab({ sdk: 'held' })
      const startedAt = await tab.now()
      await playAll(tab.page)
      const playedAt = await tab.now()
      await Bun.sleep(300)
      tab.release()
      await sdkReady(tab.page)
      await flushSdk(tab.page)
      const events = await tab.events(COUNT)
      await tab.close()

      expect(events.filter(isWithoutSdk)).toEqual([])
      expect(gistOf(events)).toEqual(gistOf(caughtBySdk))
      const extrasOf = (list: SentryEvent[]) => list.flatMap(({ extra }) => (extra ? [JSON.stringify(extra)] : []))
      expect(extrasOf(events).toSorted()).toEqual(extrasOf(caughtBySdk).toSorted())
      const crumbs = events.flatMap(({ breadcrumbs = [] }) =>
        breadcrumbs.filter(({ category }) => category === 'fixture'),
      )
      expect(crumbs.length).toBeGreaterThan(0)
      for (const { timestamp } of [...events, ...crumbs]) expect(timestamp).toBeWithin(startedAt, playedAt + 0.001)
    })

    test('не-исключения описывает сам SDK, чем бы они ни были', async () => {
      const tabs = await Promise.all([openTab(), openTab({ sdk: 'held' })])
      await sdkReady(tabs[0].page)
      for (const { page } of tabs) for (const scenario of ODD) await play(page, scenario)
      tabs[1].release()
      await sdkReady(tabs[1].page)
      await Promise.all(tabs.map(({ page }) => flushSdk(page)))
      const [live, late] = await Promise.all(tabs.map(({ events }) => events(ODD.length)))
      await Promise.all(tabs.map(({ close }) => close()))

      expect(live).toHaveLength(ODD.length)
      expect(gistOf(late!)).toEqual(gistOf(live!))
    })

    test('уходит без SDK, если он не пришёл: с тем же заголовком, стеком и метками', async () => {
      const tab = await openTab({ sdk: LOST })
      const startedAt = await tab.now()
      await playAll(tab.page)
      const playedAt = await tab.now()
      const events = await tab.events(COUNT)
      await tab.close()

      expect(events.filter((event) => !isWithoutSdk(event))).toEqual([])
      expect(gistOf(events)).toEqual(gistOf(caughtBySdk))
      for (const { timestamp } of events) expect(timestamp).toBeWithin(startedAt, playedAt + 0.001)
      /* Sentry finds the source by the map id: without it the same failure would become a new issue. */
      const [rejected, bySdk] = [events, caughtBySdk].map((list) =>
        list.find(({ exception }) => exception?.values.at(-1)?.value === 'rejected boom'),
      )
      expect(rejected?.debug_meta?.images).toHaveLength(1)
      expect(bySdk?.debug_meta?.images).toEqual(expect.arrayContaining(rejected!.debug_meta!.images!))
    })

    test('ещё до монтирования — тоже: SDK грузится сразу, адрес и время — той минуты', async () => {
      const tab = await openTab({ sdk: 'held', path: '/?early=rejected,logged,console&page=2&token=QUERY-SECRET' })
      const requested = tab.requests.length
      const mountedAt = await tab.now()
      await tab.page.getByRole('link', { name: 'other' }).click()
      await tab.page.waitForURL('**/other')
      await Bun.sleep(300)
      tab.release()
      await sdkReady(tab.page)
      await flushSdk(tab.page)
      const events = await tab.events(3)
      await tab.close()

      expect(requested).toBe(1)
      expect(titlesOf(events)).toEqual(['[fixture] save failed: quota exceeded', 'raw warning', 'rejected boom'])
      for (const { timestamp, request } of events) {
        expect(timestamp).toBeLessThan(mountedAt)
        const { searchParams } = new URL(request!.url!)
        expect([searchParams.get('page'), searchParams.get('token')]).toEqual(['2', '[Filtered]'])
      }
    })

    test('одна ошибка разными дорогами — одно событие', async () => {
      const [held, lost] = await Promise.all([openTab({ sdk: 'held' }), openTab({ sdk: LOST })])
      await Promise.all([held, lost].map(({ page }) => play(page, 'echoed')))
      held.release()
      await sdkReady(held.page)
      await flushSdk(held.page)
      const events = await Promise.all([held.events(1), lost.events(1)])
      await Promise.all([held.close(), lost.close()])

      expect(events.map(titlesOf)).toEqual([['echoed boom'], ['echoed boom']])
    })

    test('one fault that repeats does not take the places of other errors, with the SDK or without it', async () => {
      const [held, lost] = await Promise.all([openTab({ sdk: 'held' }), openTab({ sdk: LOST })])
      for (const { page } of [held, lost]) {
        await play(page, 'table')
        await play(page, 'rejected')
      }
      held.release()
      await sdkReady(held.page)
      await flushSdk(held.page)
      const events = await Promise.all([held.events(3), lost.events(3)])
      await Promise.all([held.close(), lost.close()])

      const expected = ['bad date', 'bad price', 'rejected boom']
      expect(events.map(titlesOf)).toEqual([expected, expected])
    })

    test('a value that throws when read costs neither the rest of the queue nor the time of what comes later', async () => {
      const tab = await openTab({ sdk: 'held' })
      await play(tab.page, 'getter')
      await play(tab.page, 'rejected')
      await Bun.sleep(1500)
      tab.release()
      await sdkReady(tab.page)
      const later = await tab.now()
      await play(tab.page, 'console')
      await flushSdk(tab.page)
      const events = await tab.events(3)
      await tab.close()

      expect(titlesOf(events)).toEqual(['Object captured as exception with keys: code', 'raw warning', 'rejected boom'])
      const warning = events.find(({ exception }) => exception?.values[0]?.value === 'raw warning')
      expect(warning?.timestamp).toBeGreaterThanOrEqual(later - 0.1)
    })

    test('thrown text from before the SDK does not carry the stack of the SDK file', async () => {
      const tab = await openTab({ sdk: 'held' })
      await play(tab.page, 'hook-text')
      tab.release()
      await sdkReady(tab.page)
      await flushSdk(tab.page)
      const [event] = await tab.events(1)
      await tab.close()

      expect(titlesOf([event!])).toEqual(['thrown text'])
      expect(event!.exception?.values[0]?.stacktrace).toBeUndefined()
    })

    test('лавина ошибок память не копит: доходят первые тридцать', async () => {
      const tab = await openTab({ sdk: 'held' })
      await play(tab.page, 'flood')
      tab.release()
      await sdkReady(tab.page)
      await flushSdk(tab.page)
      const events = await tab.events(30)
      await tab.close()

      expect(titlesOf(events)).toEqual(Array.from({ length: 30 }, (_item, index) => `flood ${index}`).toSorted())
    })
  })

  describe('страницу закрыли раньше, чем пришёл SDK', () => {
    test.each<[string, () => void]>([
      ['ушли на другую', () => undefined],
      /* The browser reported earlier that the tab is hidden, and there is no `visibilitychange` on close: here there is one, but empty. */
      ['закрыли скрытую', () => Object.defineProperty(document, 'visibilityState', { get: () => 'visible' })],
    ])('%s → замеченное уходит без SDK', async (_name, script) => {
      const tab = await openTab({ sdk: 'held', before: (page) => page.addInitScript(script) })
      await play(tab.page, 'rejected')
      await play(tab.page, 'logged')
      const before = await tab.events(0)
      await tab.page.goto('about:blank')
      const events = await tab.events(2)
      await tab.close()

      expect(before).toEqual([])
      expect(titlesOf(events)).toEqual(['[fixture] save failed: quota exceeded', 'rejected boom'])
      expect(events.every(isWithoutSdk)).toBe(true)
    })

    test.each([
      ['сбоев не было', [], { status: 'ok', errors: 0 }],
      ['только обработанный', ['hook'], { status: 'ok', errors: 1 }],
      ['непойманный', ['rejected', 'logged'], { status: 'unhandled', errors: 1 }],
    ])('отметка сеанса всё равно одна: %s', async (_name, scenarios, expected) => {
      const tab = await openTab({ sdk: 'held', before: neverIdle })
      for (const scenario of scenarios) await play(tab.page, scenario)
      await tab.page.goto('about:blank')
      await tab.events(scenarios.length)
      await tab.close()

      expect(tab.marks()).toHaveLength(1)
      const [, , mark] = tab.marks()[0]!.split('\n')
      expect(JSON.parse(mark!)).toMatchObject({
        ...expected,
        init: true,
        attrs: { release: 'release-1', environment: 'production' },
      })
    })

    test('ушли и вернулись, браузер страницу сохранил → отметка по-прежнему одна', async () => {
      const tab = await openTab({ sdk: 'held' })
      await tab.page.evaluate(() => {
        for (const type of ['pagehide', 'pageshow']) {
          window.dispatchEvent(new PageTransitionEvent(type, { persisted: true }))
        }
      })
      tab.release()
      await sdkReady(tab.page)
      await flushSdk(tab.page)
      await tab.close()
      await tab.events(0)

      expect(tab.marks()).toHaveLength(1)
    })

    test('свернули → то же, а вернулись — SDK второй раз о том же не скажет', async () => {
      const tab = await openTab({ sdk: 'held' })
      await play(tab.page, 'same')
      await play(tab.page, 'logged')
      await hide(tab.page)
      const hidden = await tab.events(2)
      tab.release()
      await sdkReady(tab.page)
      await play(tab.page, 'same')
      await play(tab.page, 'console')
      await flushSdk(tab.page)
      const events = await tab.events(3)
      await tab.close()

      expect(hidden.every(isWithoutSdk)).toBe(true)
      expect(titlesOf(hidden)).toEqual(['[fixture] save failed: quota exceeded', 'same boom'])
      expect(titlesOf(events.filter((event) => !isWithoutSdk(event)))).toEqual(['raw warning'])
      expect(events).toHaveLength(3)
      expect(tab.marks()).toHaveLength(1)
      expect(JSON.parse(tab.marks()[0]!.split('\n')[2]!)).toMatchObject({ status: 'unhandled', errors: 1 })
    })

    test('more than the browser sends in the background -> an open tab still sends everything', async () => {
      const tab = await openTab({ sdk: 'held' })
      /* The browser tells about a rejection later than the code that caused it has returned. */
      const isTold = await tab.page.evaluateHandle(() => {
        const told = { count: 0 }
        window.addEventListener('unhandledrejection', () => (told.count += 1))
        return told
      })
      await play(tab.page, 'heavy')
      await tab.page.waitForFunction(({ count }) => count === 30, isTold)
      await hide(tab.page)
      const events = await tab.events(30)
      await tab.close()

      expect(events).toHaveLength(30)
      expect(new Set(titlesOf(events).map((title) => title.slice(0, 8))).size).toBe(30)
    })
  })

  describe('файл SDK не пришёл', () => {
    const answer =
      (status: number, contentType: string, body: string): SdkFile =>
      (route) =>
        route.fulfill({ status, contentType, body })

    test.each<[string, SdkFile, string]>([
      ['соединение оборвалось', LOST, '/'],
      ['выкатка его убрала', answer(404, 'text/plain', ''), '/'],
      ['вместо него пришла страница', answer(200, 'text/html', '<!doctype html>'), '/'],
      ['он не исполнился', answer(200, 'text/javascript', 'throw new Error("старый браузер")'), '/'],
      ['это случилось до монтирования', LOST, '/?early=hook'],
    ])('%s → вкладка цела, ошибки уходят без него, второй попытки нет', async (_name, sdk, path) => {
      const tab = await openTab({ sdk, path })
      await play(tab.page, 'rejected')
      await tab.events(1)
      await play(tab.page, 'logged')
      /* The guard's chunk check takes up to one and a half seconds: within that time it would have had its say. */
      const events = await tab.events(2, 2000)
      const screens = await tab.page.locator('[data-sdg-dead-load]').count()
      await tab.close()

      const early = path === '/' ? [] : ['hook boom']
      expect(titlesOf(events)).toEqual(['[fixture] save failed: quota exceeded', ...early, 'rejected boom'].toSorted())
      expect(events.every(isWithoutSdk)).toBe(true)
      expect(tab.requests).toHaveLength(1)
      expect(tab.documents).toHaveLength(1)
      expect(screens).toBe(0)
      expect(tab.failures).toEqual([])
    })

    test('чанк приложения, упавший в это же время, guard видит — один раз', async () => {
      const laterFile = await fileWith((source) => source.endsWith('app/later.ts'))
      let isDown = true
      const tab = await openTab({
        sdk: 'held',
        before: (page) => page.route(`**/${laterFile}`, (route) => (isDown ? route.abort() : route.continue())),
      })
      await play(tab.page, 'rejected')
      await tab.page.evaluate(`play('later')`)
      await tab.page.waitForTimeout(200)
      isDown = false
      for (let attempt = 0; tab.failures.length < 2 && attempt < 800; attempt += 1) await Bun.sleep(25)
      await tab.close()

      expect(tab.failures).toEqual(['vite:preloadError', 'not-stale'])
      expect(tab.documents).toHaveLength(1)
    })

    test('предзагрузка по ссылке, упавшая, пока он грузится, → вкладка цела: этой страницы никто не ждёт', async () => {
      const pageFile = await fileWith((source) => source.endsWith('app/pages/styled.vue'))
      const { promise: isProbed, resolve: probed } = Promise.withResolvers<undefined>()
      const tab = await openTab({
        sdk: 'held',
        before: (page) =>
          page.route('**/_nuxt/*.js', async (route) => {
            /* Safari does not name the failed file, and the guard checks the entry file: that one must be missing too. */
            const isProbe = route.request().resourceType() === 'fetch'
            if (isProbe) probed(undefined)
            if (isProbe || route.request().url().endsWith(pageFile)) await route.fulfill({ status: 404, body: '' })
            else await route.fallback()
          }),
      })
      await play(tab.page, 'rejected')
      await tab.page.getByRole('link', { name: 'styled' }).hover()
      await isProbed
      /* The verdict is in, and a reload, had one been started, would have had time to happen. */
      await Bun.sleep(700)
      await tab.close()

      expect(tab.documents).toHaveLength(1)
    })

    test('чанк страницы, упавший вместе с ним до монтирования, → автоповтор guard, как обычно', async () => {
      const pageFile = await fileWith((source) => source.endsWith('app/pages/[...path].vue'))
      let documents = 0
      const tab = await openTab({
        sdk: 'held',
        path: '/?early=hook',
        before: async (page) => {
          page.on('request', (request) => {
            if (request.isNavigationRequest()) documents += 1
          })
          await page.route(`**/${pageFile}`, async (route) => {
            if (documents > 1) return await route.continue()
            await Bun.sleep(300)
            await route.abort()
          })
        },
      })
      await tab.close()

      expect(tab.documents.map((url) => new URL(url).searchParams.get('sdg-retry'))).toEqual([null, 'chunk'])
    })

    test('стиль страницы, упавший, пока он грузится, → страница открывается без стиля, как обычно', async () => {
      const tab = await openTab({ sdk: 'held', before: (page) => page.route('**/*.css', (route) => route.abort()) })
      await play(tab.page, 'rejected')
      await tab.page.getByRole('link', { name: 'styled' }).click()
      await tab.page.getByText('со стилем').waitFor({ timeout: 5000 })
      await tab.close()

      expect(tab.documents).toHaveLength(1)
    })

    test('сети нет → ошибка ждёт её и уходит', async () => {
      const tab = await openTab({ sdk: LOST })
      await tab.page.context().setOffline(true)
      await play(tab.page, 'rejected')
      await hide(tab.page)
      const offline = await tab.events(0)
      await tab.page.context().setOffline(false)
      const events = await tab.events(1)
      await tab.close()

      expect(offline).toEqual([])
      expect(titlesOf(events)).toEqual(['rejected boom'])
    })

    test('одинаковые подряд — одно событие, как у SDK', async () => {
      const tab = await openTab({ sdk: LOST })
      await play(tab.page, 'repeated')
      const events = await tab.events(1)
      await tab.close()

      expect(titlesOf(events)).toEqual(['repeated boom'])
    })

    test('шум, ожидаемый отказ и чужой код отсеяны и без SDK', async () => {
      const tab = await openTab({ sdk: LOST })
      await tab.page.route('**/unreachable', (route) => route.abort())
      await play(tab.page, 'noise')
      await play(tab.page, 'refused')
      await play(tab.page, 'resize')
      await tab.page.addScriptTag({ content: 'void Promise.reject(new Error("вставлено браузером"))' })
      /* A script from a foreign domain: instead of the error the browser gives «Script error.» */
      await tab.page.route('**/foreign.js', (route) =>
        route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("чужая")' }),
      )
      await tab.page.addScriptTag({ url: 'http://cdn.example.com/foreign.js' })
      const events = await tab.events(0, 1000)
      await tab.close()

      expect(events).toEqual([])
    })

    test('секретов без SDK нет тоже: ни в тексте, ни в полях, ни в адресе страницы', async () => {
      const tab = await openTab({ sdk: LOST, path: '/?token=QUERY-SECRET&page=2' })
      await play(tab.page, 'secret')
      const [event] = await tab.events(1)
      await tab.close()

      expect(event?.message).toBe('[fixture] login failed: postgresql://app:[Filtered]@db/app')
      expect(event?.request?.url).toContain('?token=[Filtered]&page=2')
      expect(tab.envelopes().join('\n')).not.toMatch(/(?:FIELD|TEXT|QUERY)-SECRET/u)
    })
  })

  /* Chromium counts a response not read to the end as an in-flight request, and `keepalive` requests get 64 KB for the whole page. */
  test.each<[string, SdkFile]>([
    ['через SDK', 'free'],
    ['без него', LOST],
  ])('много событий подряд %s — доходят все', async (_name, sdk) => {
    const tab = await openTab({ sdk })
    if (sdk === 'free') await sdkReady(tab.page)
    for (let count = 1; tab.envelopes().join('').length < 96 * 1024; count += 1) {
      await play(tab.page, 'fresh')
      expect(await tab.events(count, 0)).toHaveLength(count)
    }
    await tab.close()
  })

  test('тестовый стенд и отключённый маршрут: файла SDK вкладка не просит, ничего не шлёт, логгер печатает', async () => {
    const tabs = await Promise.all([openTab({ host: '127.0.0.1' }), openTab({ path: '/check/a' })])
    for (const { page } of tabs) for (const scenario of ['rejected', 'logged', 'console']) await play(page, scenario)
    await Bun.sleep(3000)
    await Promise.all(tabs.map(({ page }) => page.goto('about:blank')))
    await Promise.all(tabs.map(({ events }) => events(0)))
    await Promise.all(tabs.map(({ close }) => close()))

    for (const { requests, printed, envelopes } of tabs) {
      expect(requests).toEqual([])
      expect(envelopes()).toEqual([])
      expect(printed.filter((line) => line.startsWith('[fixture]'))).toEqual([
        expect.stringMatching(/^\[fixture\] save failed .*quota exceeded/u),
      ])
    }
  })

  test('значение, которое бросает при чтении, не роняет ни того, кто пишет, ни запуск SDK', async () => {
    const tab = await openTab({ sdk: 'held' })
    await play(tab.page, 'hostile')
    const survived = await tab.page.evaluate(() => Reflect.get(window, 'survived'))
    tab.release()
    await sdkReady(tab.page)
    await play(tab.page, 'console')
    await flushSdk(tab.page)
    const events = await tab.events(1)
    await tab.close()

    expect(survived).toBe(true)
    /* Had the recording not stopped, the line would arrive twice: from it and from the SDK. */
    expect(titlesOf(events).filter((title) => title === 'raw warning')).toHaveLength(1)
  })

  test('консоль: каждая строка напечатана один раз — и до SDK, и после', async () => {
    const tab = await openTab({ sdk: 'held' })
    const lines = () => tab.printed.filter((line) => /^\[fixture\] save failed|^raw warning/u.test(line))
    await play(tab.page, 'logged')
    await play(tab.page, 'console')
    const early = lines()
    tab.release()
    await sdkReady(tab.page)
    await play(tab.page, 'logged')
    await play(tab.page, 'console')
    const all = lines()
    await tab.close()

    expect(early).toEqual([expect.stringMatching(/^\[fixture\] save failed .*quota exceeded/u), 'raw warning'])
    expect(all).toEqual([...early, ...early])
  })

  test('обработчик, поставленный до SDK и ещё раз после, событие получает один раз', async () => {
    const tab = await openTab({ sdk: 'held' })
    await play(tab.page, 'rejected')
    await tab.page.evaluate(() => {
      Object.assign(window, { pings: 0, onPing: () => Reflect.set(window, 'pings', Reflect.get(window, 'pings') + 1) })
      window.addEventListener('ping', Reflect.get(window, 'onPing'))
    })
    tab.release()
    await sdkReady(tab.page)
    const pings = await tab.page.evaluate(() => {
      window.addEventListener('ping', Reflect.get(window, 'onPing'))
      window.dispatchEvent(new Event('ping'))
      return Reflect.get(window, 'pings')
    })
    await tab.close()

    expect(pings).toBe(1)
  })
})
