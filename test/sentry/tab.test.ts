import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SourceMap } from 'node:module'
import { join } from 'node:path'

import type { Browser, Page, Route } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { eventsOf, type FakeSentry, type SentryEvent, startFakeSentry } from './helpers/fake-sentry.ts'
import { play } from './helpers/tab.ts'

/* The reporter of the tab in a consumer's production build: what an event of each failure looks like, what does not become an event, and how
   events leave the tab. The shapes are those the Sentry SDK gave to the same failures: an open issue must know its next event. */

setDefaultTimeout(60_000)

let sentry: FakeSentry
let dir: string
let server: ReturnType<typeof spawnServer>
/** Sits in front of the server and records what each tab sent. */
let front: Bun.Server<undefined>
const sent: { host: string; envelope: string }[] = []
/** The tabs the store asks to be silent, by host: for how many seconds. */
const pauses = new Map<string, string>()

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
      if (pathname === '/api/sentry-tunnel') {
        sent.push({ host: hostname, envelope: body! })
        const pause = pauses.get(hostname)
        if (pause !== undefined) return Response.json({ status: 429 }, { headers: { 'retry-after': pause } })
      }
      return await fetch(origin + pathname + search, { method: request.method, headers: request.headers, body })
    },
  })
}, 300_000)
afterAll(async () => {
  server?.kill()
  await Promise.all([front?.stop(true), server?.exited, sentry?.stop(), dir && removeFixture(dir)])
})

const mapOf = (file: string) => Bun.file(join(dir, '.nuxt/dist/client/_nuxt', `${file}.map`))

/** The modules the file is built from. */
async function sourcesOf(file: string): Promise<string[]> {
  const map = mapOf(file)
  return (await map.exists()) ? (await map.json()).sources : []
}

/** The build file that contains the module: the names change from build to build. */
async function fileWith(isWanted: (source: string) => boolean): Promise<string> {
  for await (const file of new Bun.Glob('*.js').scan(join(dir, '.output/public/_nuxt'))) {
    if ((await sourcesOf(file)).some(isWanted)) return file
  }
  throw new Error('в сборке нет такого модуля')
}

test('there is not a line of `@sentry` in any file for the browser, and the reporter does not come separately', async () => {
  const files = await Array.fromAsync(new Bun.Glob('*.js').scan(join(dir, '.output/public/_nuxt')))
  const html = await (await fetch(front.url)).text()
  const reporter = await fileWith((source) => source.endsWith('nuxt-stack/src/sentry/runtime/plugin.client.ts'))

  expect(html).toContain(reporter)
  expect((await Promise.all(files.map(sourcesOf))).flat().filter((source) => source.includes('/@sentry/'))).toEqual([])
})

let opened = 0

describe.each(engines)('$name', ({ name: engine, launch }) => {
  const isChromium = engine === 'chromium'
  let browser: Browser
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser?.close())

  interface TabOptions {
    path?: string
    host?: string
    before?: (page: Page) => unknown
  }

  /** A tab on its own loopback address: a closed one still sends, and its envelopes must not be mixed up with
   *  others. Such an address is not in the list of test stands, so browser Sentry works on it. */
  async function openTab({ path = '/', host = `127.0.1.${(opened += 1)}`, before }: TabOptions = {}) {
    const context = await browser.newContext()
    const page = await context.newPage()
    const documents: string[] = []
    const printed: string[] = []
    /* What the deploy guard, Nuxt and the project would see: chunk failure events and guard outcomes. */
    const failures: string[] = []
    page.on('console', (message) => printed.push(message.text()))
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url())
    })
    await page.exposeFunction('reportFailure', (text: string) => failures.push(text))
    await page.addInitScript(() => {
      const report = Reflect.get(window, 'reportFailure') as (text: string) => void
      window.addEventListener('vite:preloadError', () => report('vite:preloadError'))
      window.addEventListener('app:chunk-reload-blocked', (event) => report((event as CustomEvent).detail.reason))
    })
    await page.route('**/unreachable*', (route) => route.abort())
    await before?.(page)
    await page.goto(`http://${host}:${front.port}${path}`)
    await page.getByRole('button').waitFor()

    /* Without the tab's own host: events of different tabs are compared with each other. */
    const envelopes = () =>
      sent.flatMap((item) => (item.host === host ? item.envelope.replaceAll(host, 'app.example.com') : []))
    const own = () => envelopes().flatMap(eventsOf)
    return {
      page,
      host,
      documents,
      printed,
      failures,
      envelopes,
      /** Wait for `count` events from the tab and a bit longer: extra ones must have time to show themselves. */
      async events(count: number, settleMs = 400): Promise<SentryEvent[]> {
        for (let attempt = 0; own().length < count && attempt < 400; attempt += 1) await Bun.sleep(25)
        await Bun.sleep(settleMs)
        return own()
      },
      close: () => context.close(),
    }
  }

  const titlesOf = (events: SentryEvent[]) =>
    events.map(({ message, exception }) => exception?.values.at(-1)?.value ?? message ?? '').toSorted()

  /** All that arrives from a tab where one scenario is played. */
  async function eventsAfter(scenario: string, options?: TabOptions): Promise<SentryEvent[]> {
    const tab = await openTab(options)
    if (scenario === 'click') await tab.page.getByRole('button').click()
    else await play(tab.page, scenario)
    const events = await tab.events(1)
    await tab.close()
    return events
  }

  /** The tab was minimized. The page is not told about its return. */
  const hide = (page: Page) =>
    page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      Reflect.deleteProperty(document, 'visibilityState')
    })

  describe('an event', () => {
    interface Frame {
      filename?: string
      lineno?: number
      colno?: number
    }
    async function placeOf(frame: Frame | undefined) {
      const map = await mapOf(frame?.filename?.split('/_nuxt/')[1] ?? '').json()
      const entry = new SourceMap(map).findEntry(frame!.lineno! - 1, frame!.colno! - 1)
      if (!('originalSource' in entry)) throw new Error('not in the map')
      const source: string = map.sourcesContent[map.sources.indexOf(entry.originalSource)]
      return { file: entry.originalSource, line: source.split('\n')[entry.originalLine]!.trim() }
    }
    const sourceOf = async (frame: Frame | undefined): Promise<string> => (await placeOf(frame)).file
    /** The line of the source a frame points to. */
    const lineOf = async (frame: Frame | undefined): Promise<string> => (await placeOf(frame)).line

    const REJECTION = { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false }
    const UNCAUGHT = { type: 'auto.browser.global_handlers.onerror', handled: false }
    const REPORTED = { type: 'generic', handled: true }
    const PRINTED = { type: 'auto.core.capture_console', handled: true }
    const chained = (source: string, id: number, parent: number) => ({
      type: 'chained',
      handled: true,
      source,
      exception_id: id,
      parent_id: parent,
    })

    /* The scenario, the exceptions with what caught them, the line where it broke, the rest. */
    test.each<[string, [string, object][], string | undefined, object?]>([
      [
        'uncaught',
        [
          ['TypeError: the cause', chained('cause', 1, 0)],
          ['RangeError: uncaught boom', { ...UNCAUGHT, exception_id: 0 }],
        ],
        "throw new RangeError('uncaught boom', { cause: new TypeError('the cause') })",
      ],
      /* WebKit names the end of the function. */
      [
        'uncaught-text',
        [['Error: uncaught text', { ...UNCAUGHT, synthetic: true }]],
        isChromium ? "throw 'uncaught text'" : '}',
      ],
      ['rejected', [['RangeError: rejected boom', REJECTION]], 'rejected: ()'],
      [
        'rejected-text',
        [['UnhandledRejection: Non-Error promise rejection captured with value: rejected text', REJECTION]],
        undefined,
      ],
      [
        'rejected-nothing',
        [['UnhandledRejection: Non-Error promise rejection captured with value: undefined', REJECTION]],
        undefined,
      ],
      [
        'rejected-object',
        [
          [
            'UnhandledRejection: Object captured as promise rejection with keys: code, message',
            { ...REJECTION, synthetic: true },
          ],
        ],
        undefined,
        { extra: { __serialized__: { message: 'no wallet', code: 4900 } } },
      ],
      [
        'rejected-holder',
        [['RangeError: held boom', { ...REJECTION, synthetic: true }]],
        "'rejected-holder': ()",
        { extra: { __serialized__: { code: 7, error: { name: 'RangeError', message: 'held boom' } } } },
      ],
      [
        'rejected-event',
        [['Event: Event `Event` (type=failed) captured as promise rejection', { ...REJECTION, synthetic: true }]],
        undefined,
        { extra: { __serialized__: { type: 'failed', isTrusted: false } } },
      ],
      [
        'rejected-worker',
        [
          [
            'ErrorEvent: Event `ErrorEvent` captured as promise rejection with message `worker is gone`',
            { ...REJECTION, synthetic: true },
          ],
        ],
        undefined,
      ],
      ['rejected-response', [['Error: [object Response]', { ...REJECTION, synthetic: true }]], undefined],
      ['hook', [['SyntaxError: hook boom', REPORTED]], 'hook: ()'],
      ['hook-text', [['Error: thrown text', { ...REPORTED, synthetic: true }]], undefined],
      [
        'getter',
        [['Error: Object captured as exception with keys: code', { ...REPORTED, synthetic: true }]],
        undefined,
        { extra: { __serialized__: { code: '**non-serializable** (Error: do not read)' } } },
      ],
      ['constructed', [['RangeError: constructor boom', UNCAUGHT]], 'if (shouldFail)'],
      ['async', [['RangeError: method boom', REJECTION]], "throw new RangeError('method boom')"],
      ['in-native', [['RangeError: native boom', UNCAUGHT]], "throw new RangeError('native boom')"],
      ['no-message', [['RangeError: No error message', REJECTION]], "'no-message': ()"],
      ['no-stack', [['RangeError: stackless boom', REJECTION]], undefined],
      ['long', [[`RangeError: ${'x'.repeat(2000)}...`, REJECTION]], 'long: ()'],
      [
        'causes',
        [6, 5, 4, 3, 2, 1].map((depth) => [
          `RangeError: cause ${depth}`,
          depth === 1 ? { ...REJECTION, exception_id: 0 } : chained('cause', depth - 1, depth - 2),
        ]),
        'for (let depth = 8',
      ],
      [
        'aggregate',
        [
          ['URIError: deep', chained('cause', 3, 2)],
          ['TypeError: second', chained('errors[2]', 2, 0)],
          ['RangeError: first', chained('errors[0]', 1, 0)],
          ['AggregateError: all failed', { ...REJECTION, is_exception_group: true, exception_id: 0 }],
        ],
        'new AggregateError',
      ],
      [
        'console',
        [['console.warn: raw warning', PRINTED]],
        isChromium ? "console: () => console.warn('raw warning')" : undefined,
        { level: 'warning', logger: 'console', extra: { arguments: ['raw warning'] } },
      ],
      [
        'console-error',
        [['EvalError: printed boom', PRINTED]],
        "'console-error': ()",
        { level: 'error', logger: 'console', extra: { arguments: ['library says', { name: 'EvalError' }] } },
      ],
      [
        'console-fields',
        [['console.error: library says [object Object] 42', PRINTED]],
        isChromium ? "'console-fields': ()" : undefined,
        { extra: { arguments: ['library says', { code: 7 }, 42] } },
      ],
      [
        'logged-error',
        [['URIError: smtp boom', REPORTED]],
        "'logged-error': ()",
        {
          level: 'warning',
          tags: { source: 'fixture' },
          extra: { logger: '[fixture] mail is late', args: [{ id: 7 }, { name: 'URIError' }] },
        },
      ],
    ])('%s', async (scenario, exceptions, line, rest = {}) => {
      const [event, ...others] = await eventsAfter(scenario)
      const values = event?.exception?.values ?? []
      const frame = values.at(-1)?.stacktrace?.frames?.at(-1)

      expect(others).toEqual([])
      expect(values.map(({ type, value, mechanism }) => [`${type}: ${value}`, mechanism])).toEqual(exceptions as never)
      if (line !== undefined) expect(await lineOf(frame)).toContain(line)
      expect(frame === undefined).toBe(line === undefined && !scenario.startsWith('console'))
      expect(event).toMatchObject({
        level: 'error',
        release: 'release-1',
        platform: 'javascript',
        environment: 'production',
        sdk: { name: 'nuxt-stack.early-beacon' },
        contexts: { culture: { timezone: expect.any(String), locale: expect.any(String) } },
        request: { headers: { 'User-Agent': expect.stringContaining('AppleWebKit') } },
        ...rest,
      })
    })

    test('names of the frames are those the engine gives, native ones too', async () => {
      const [event] = await eventsAfter('in-native')
      const frames = event!.exception!.values[0]!.stacktrace!.frames!
      const native = isChromium
        ? { function: 'Array.forEach', filename: '<anonymous>', in_app: true }
        : { function: 'forEach', filename: '[native code]', in_app: true }

      expect(frames).toContainEqual(native)
      expect(frames.at(-1)).toEqual({
        function: '?',
        filename: expect.stringContaining('/_nuxt/'),
        in_app: true,
        lineno: expect.any(Number),
        colno: expect.any(Number),
      })
    })

    test('lines of the message are no frames', async () => {
      const [event] = await eventsAfter('message-lines')
      const { value, stacktrace } = event!.exception!.values[0]!

      expect(value).toContain("at time zone 'UTC'")
      expect(JSON.stringify(stacktrace)).not.toMatch(/time zone|cdn\.example/u)
      expect(await lineOf(stacktrace?.frames?.at(-1))).toMatch(/message-lines|new RangeError\("select/u)
    })

    test('a line of the logger: its own title, its place, its arguments', async () => {
      const [event] = await eventsAfter('logged')

      expect(event).toMatchObject({
        message: '[fixture] save failed: quota exceeded',
        level: 'error',
        tags: { source: 'fixture' },
        extra: { message: 'save failed', args: [{ error: 'quota exceeded' }] },
      })
      expect(event?.exception).toBeUndefined()
      const frame = event?.threads?.values[0]?.stacktrace?.frames?.at(-1)
      expect(await lineOf(frame)).toContain(isChromium ? "logged: () => logger.error('save failed'" : '')
    })

    test('a failure of a component names it and the place Vue caught it at, whoever tells of it first', async () => {
      const events = await eventsAfter('click')

      expect(titlesOf(events)).toEqual(['click boom'])
      expect(events[0]?.contexts?.vue).toEqual({ componentName: '<app>', lifecycleHook: 'runtime-5' })
      expect(events[0]?.breadcrumbs).toMatchObject([
        { category: 'ui.click', message: 'body > div#__nuxt > main > button' },
        { category: 'console', level: 'error' },
      ])
    })

    test('a request that failed: the address in the event alone, and the place in the source', async () => {
      const tab = await openTab()
      await play(tab.page, 'unreachable-logged')
      const [event] = await tab.events(1)
      const said = await tab.page.evaluate(() => fetch('/unreachable').then(() => 'it came', String))
      await tab.close()
      const { value, stacktrace } = event!.exception!.values[0]!
      const lines = await Promise.all(
        stacktrace!.frames!.filter(({ filename }) => filename?.includes('/_nuxt/')).map((frame) => lineOf(frame)),
      )

      expect(said).toBe(isChromium ? 'TypeError: Failed to fetch' : 'TypeError: Load failed')
      expect(value).toBe(`${said.slice(11)} (app.example.com:${front.port})`)
      const files = await Promise.all(stacktrace!.frames!.map((frame) => sourceOf(frame).catch(() => '')))
      expect(files.filter((file) => file.endsWith('src/sentry/runtime/utils/watch.ts'))).toEqual([])
      expect(lines).toContainEqual(expect.stringContaining("fetch('/unreachable?token=QUERY-SECRET')"))
    })

    test('arguments of any kind', async () => {
      const [event] = await eventsAfter('odd')

      expect(event?.extra?.args).toEqual([
        {
          loop: { name: 'loop', self: '[Circular ~]' },
          deep: { deep: { deep: { deep: { deep: { deep: '[Object]' } } } } },
          throwing: { fine: 1, bad: '**non-serializable** (Error: do not read)' },
          node: '[HTMLElement: body > div#__nuxt > main > button]',
          page: ['[Window]', '[Document]'],
          call: expect.stringMatching(/^\[Function: .+\]$/u),
          mark: '[Symbol(mark)]',
          big: '[BigInt: 12]',
          numbers: ['[NaN]', '[Infinity]', 1.5],
          nothing: [null, null],
          day: '1970-01-01T00:00:00.000Z',
          component: '[VueViewModel]',
          order: {},
          map: {},
          inner: { name: 'TypeError', message: 'inner boom', stack: expect.any(String), code: 7 },
          text: 'y'.repeat(5000),
          event: { type: 'ping', target: null, currentTarget: null, detail: { id: 7 }, isTrusted: false },
          bytes: ['[object Uint8Array]', '[object ArrayBuffer]'],
          list: expect.any(Array),
        },
      ])
      const { list } = (event!.extra!.args as { list: unknown[] }[])[0]!
      expect(list.slice(-2)).toEqual([{ id: 999 }, '[MaxProperties ~]'])
      /* A whole store must not make an event no store takes. */
      expect(JSON.stringify(event).length).toBeLessThan(300_000)
    })

    test('breadcrumbs: the console, requests with their outcome, navigation, clicks and typing', async () => {
      const tab = await openTab({ path: '/?page=2&token=QUERY-SECRET' })
      const startedAt = await tab.page.evaluate(() => Date.now() / 1000)
      await tab.page.getByRole('link', { name: 'other' }).focus()
      await tab.page.getByRole('textbox').pressSequentially('ab')
      await tab.page.getByRole('textbox').dblclick()
      await play(tab.page, 'path')
      const [event] = await tab.events(1)
      await tab.close()

      expect(event?.breadcrumbs?.map(({ timestamp: _time, ...crumb }) => crumb)).toEqual([
        { category: 'ui.input', message: 'body > div#__nuxt > main > input[type="text"][name="note"]' },
        { category: 'ui.click', message: 'body > div#__nuxt > main > input[type="text"][name="note"]' },
        {
          category: 'console',
          level: 'log',
          message: 'opened [object Object]',
          data: { arguments: ['opened', { id: 7 }], logger: 'console' },
        },
        {
          category: 'fetch',
          type: 'http',
          data: { method: 'POST', url: '/api/flush?token=[Filtered]&page=2', status_code: 200 },
        },
        {
          category: 'fetch',
          type: 'http',
          level: 'warning',
          data: { method: 'GET', url: '/api/refuse', status_code: 403 },
        },
        {
          category: 'fetch',
          type: 'http',
          level: 'error',
          data: { method: 'GET', url: `http://app.example.com:${front.port}/unreachable` },
        },
        { category: 'xhr', type: 'http', data: { method: 'POST', url: '/api/flush', status_code: 200 } },
        { category: 'xhr', type: 'http', data: { method: 'POST', url: '/unreachable', status_code: 0 } },
        { category: 'navigation', data: { from: '/?page=2&token=[Filtered]', to: '/other?page=2' } },
        { category: 'navigation', data: { from: '/other?page=2', to: '/other?page=3' } },
      ] as never)
      const times = event!.breadcrumbs!.map(({ timestamp }) => timestamp!)
      expect(times).toEqual(times.toSorted((one, other) => one - other))
      for (const time of times) expect(time).toBeWithin(startedAt, event!.timestamp! + 0.001)
    })

    test('no more than a hundred breadcrumbs, the last ones; an event is one for those after it', async () => {
      const tab = await openTab()
      await play(tab.page, 'rejected')
      await tab.events(1)
      await tab.page.evaluate(() => {
        for (let index = 0; index < 105; index += 1) console.log(`line ${index}`)
      })
      await play(tab.page, 'logged')
      const [, second] = await tab.events(2)
      await play(tab.page, 'console')
      const [, , third] = await tab.events(3)
      await tab.close()

      expect(second?.breadcrumbs).toHaveLength(100)
      expect(second?.breadcrumbs?.at(-2)?.message).toBe('line 104')
      expect(third?.breadcrumbs?.at(-2)).toMatchObject({
        category: 'sentry.event',
        message: '[fixture] save failed: quota exceeded',
      })
    })
  })

  describe('one fault is one event', () => {
    test.each([
      ['by several roads', 'echoed', ['echoed boom']],
      ['again and again', 'repeated', ['repeated boom']],
      ['in every row of a table, two at a time', 'table', ['bad date', 'bad price']],
      ['of one address with other queries', 'one-address', ['no answer']],
    ])('%s', async (_name, scenario, titles) => {
      expect(titlesOf(await eventsAfter(scenario))).toEqual(titles)
    })

    /* Twice each: the second time all of it is known. */
    test.each([
      ['a shared function called from two places', 'two-callers', ['shared boom', 'shared boom']],
      ['two addresses of one host, asked in one place', 'two-requests', ['no answer', 'no answer']],
      ['two texts that are no JSON', 'two-parses', undefined],
      ['one failure for two reasons', 'two-causes', ['shared boom', 'shared boom']],
      ['two lines of the logger around one failure', 'two-words', ['shared boom', 'shared boom']],
    ])('but %s are two', async (_name, scenario, titles) => {
      const tab = await openTab()
      await play(tab.page, scenario)
      await tab.events(2)
      await play(tab.page, scenario)
      const events = await tab.events(2)
      await tab.close()

      expect(events).toHaveLength(2)
      if (titles) expect(titlesOf(events)).toEqual(titles)
    })

    test('a poll that fails all the time: once in ten minutes', async () => {
      const tab = await openTab({ before: (page) => page.clock.install() })
      for (let minute = 0; minute < 25; minute += 1) {
        await play(tab.page, 'logged')
        await tab.page.clock.fastForward(60_000)
      }
      const events = await tab.events(3)
      await tab.close()

      expect(events).toHaveLength(3)
    })

    test('hours later: not the same error object, but a line that has come back', async () => {
      const tab = await openTab({ before: (page) => page.clock.install() })
      for (const scenario of ['same', 'console', 'console', 'logged', 'same', 'console']) {
        await play(tab.page, scenario)
        await tab.page.clock.fastForward(3_600_000)
      }
      const events = await tab.events(5)
      await tab.close()

      expect(titlesOf(events)).toEqual([
        '[fixture] save failed: quota exceeded',
        'raw warning',
        'raw warning',
        'raw warning',
        'same boom',
      ])
    })
  })

  test('noise, expected refusals and foreign code are no events', async () => {
    const tab = await openTab()
    for (const scenario of ['noise', 'refused', 'resize']) await play(tab.page, scenario)
    /* A foreign script is attributed to the address the document has at that moment. */
    await tab.page.getByRole('link', { name: 'other' }).click()
    await tab.page.waitForURL('**/other')
    /* Whatever way it runs its code later, none of our frames may get into the stack. */
    await tab.page.addScriptTag({
      content: `
        void Promise.reject(new Error('вставлено браузером'))
        setTimeout(() => { throw new Error('foreign timeout') }, 0)
        addEventListener('foreign', () => { throw new Error('foreign handler') })
        dispatchEvent(new Event('foreign'))`,
    })
    /* A script from a foreign domain: instead of the error the browser gives «Script error.» */
    await tab.page.route('**/foreign.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("чужая")' }),
    )
    await tab.page.addScriptTag({ url: 'http://cdn.example.com/foreign.js' })
    const events = await tab.events(0, 1000)
    await tab.close()

    expect(events).toEqual([])
  })

  test('no secrets: neither in the text, nor in fields, nor in addresses', async () => {
    const tab = await openTab({ path: '/?token=QUERY-SECRET&page=2' })
    await play(tab.page, 'secret')
    const [event] = await tab.events(1)
    await tab.close()

    expect(event?.message).toBe('[fixture] login failed: postgresql://app:[Filtered]@db/app')
    expect(event?.extra?.args).toMatchObject([{ password: '[Filtered]' }])
    expect(event?.request?.url).toContain('?token=[Filtered]&page=2')
    expect(tab.envelopes().join('\n')).not.toMatch(/(?:FIELD|TEXT|QUERY)-SECRET/u)
  })

  test('no half of a secret either, where a long text is clipped', async () => {
    const [event] = await eventsAfter('long-secret')

    expect(event?.exception?.values[0]?.value).toBe(`${'x'.repeat(1980)}postgresql://app:[Fi...`)
  })

  describe('the reporter itself fails', () => {
    test('on an error that cannot be read: a bare event with its text and what failed, once for each', async () => {
      const events = await eventsAfter('unreadable')

      expect(titlesOf(events)).toEqual(['cause boom', 'stack boom'])
      for (const event of events) {
        expect(event).toMatchObject({
          level: 'error',
          exception: { values: [{ type: 'RangeError' }] },
          extra: { reporter: expect.stringContaining('do not read') },
        })
      }
    })

    test('a browser without `toSorted` and with a broken `Intl` loses no event', async () => {
      const tab = await openTab()
      await tab.page.evaluate(() => {
        Reflect.deleteProperty(Array.prototype, 'toSorted')
        Intl.DateTimeFormat = function broken() {
          throw new RangeError('no such zone')
        } as never
      })
      await play(tab.page, 'rejected-object')
      await play(tab.page, 'rejected')
      const events = await tab.events(2)
      await tab.close()

      expect(titlesOf(events)).toEqual([
        'Object captured as promise rejection with keys: code, message',
        'rejected boom',
      ])
      for (const { extra } of events) expect(extra).not.toHaveProperty('reporter')
    })
  })

  test('a line of the console does not subscribe the effect that writes it to what it prints', async () => {
    const tab = await openTab()
    await play(tab.page, 'effects')
    const runs = await tab.page.waitForFunction(() => Reflect.get(window, 'runs')).then((found) => found.jsonValue())
    await tab.close()

    expect(runs).toBe(2)
  })

  test('failures before the application is mounted are told, with the address of that moment', async () => {
    const tab = await openTab({ path: '/?early=rejected,logged,console&page=2' })
    await tab.page.getByRole('link', { name: 'other' }).click()
    const events = await tab.events(3)
    await tab.close()

    expect(titlesOf(events)).toEqual(['[fixture] save failed: quota exceeded', 'raw warning', 'rejected boom'])
    for (const { request } of events) expect(request?.url).toContain('&page=2')
  })

  describe('the way out', () => {
    test('a page that is left right after an error still tells of it', async () => {
      const tab = await openTab()
      /* Playwright would hold the request for a page that is gone. */
      await tab.page.unrouteAll()
      await tab.page.evaluate(`play('rejected-hard'); location.href = 'about:blank'`)
      const events = await tab.events(1)
      await tab.close()

      expect(titlesOf(events)).toEqual(['left boom'])
    })

    test('more than the browser sends in the background: an open tab still sends everything', async () => {
      const tab = await openTab()
      await play(tab.page, 'heavy')
      await hide(tab.page)
      const events = await tab.events(30)
      await tab.close()

      expect(new Set(titlesOf(events).map((title) => title.slice(0, 8))).size).toBe(30)
    })

    /* Chromium counts a response not read to the end as an in-flight request, and `keepalive` requests get 64 KB for the whole page. */
    test('many events in a row all arrive', async () => {
      const tab = await openTab()
      for (let count = 1; tab.envelopes().join('').length < 96 * 1024; count += 1) {
        await play(tab.page, 'fresh')
        expect(await tab.events(count, 0)).toHaveLength(count)
      }
      await tab.close()
    })

    test('a flood ends at a hundred events of any hour, and what breaks after it is told', async () => {
      const tab = await openTab({ before: (page) => page.clock.install() })
      await play(tab.page, 'hook')
      await tab.page.clock.fastForward(1_800_000)
      await play(tab.page, 'flood')
      await tab.events(100)
      /* The first one is over an hour old, so there is room for one. */
      await tab.page.clock.fastForward(1_900_000)
      await play(tab.page, 'rejected')
      await play(tab.page, 'logged')
      const loud = await tab.events(101)
      await tab.page.clock.fastForward(1_800_000)
      await play(tab.page, 'console')
      const events = await tab.events(102)
      await tab.close()

      const flood = Array.from({ length: 99 }, (_item, index) => `flood ${index}`)
      expect(titlesOf(loud)).toEqual([...flood, 'hook boom', 'rejected boom'].toSorted())
      expect(titlesOf(events)).toEqual([...flood, 'hook boom', 'raw warning', 'rejected boom'].toSorted())
    })

    test('without a network an event waits for it', async () => {
      const tab = await openTab()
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

    test('the store asks for a pause: silence, and after it events again', async () => {
      const tab = await openTab()
      pauses.set(tab.host, '2')
      await play(tab.page, 'rejected')
      await tab.events(1)
      await play(tab.page, 'logged')
      const paused = await tab.events(1)
      await Bun.sleep(2000)
      await play(tab.page, 'console')
      const events = await tab.events(2)
      await tab.close()

      expect(titlesOf(paused)).toEqual(['rejected boom'])
      expect(titlesOf(events)).toEqual(['raw warning', 'rejected boom'])
    })

    test('the way is cut off: no loop, and the application sees nothing of it', async () => {
      const tries: string[] = []
      const tab = await openTab({
        before: async (page) => {
          await page.addInitScript(() => {
            Object.assign(window, { rejections: [] })
            window.addEventListener('unhandledrejection', ({ reason }) =>
              Reflect.get(window, 'rejections').push(String(reason)),
            )
          })
          await page.route('**/api/sentry-tunnel', async (route: Route) => {
            tries.push(route.request().url())
            await route.abort()
          })
        },
      })
      await play(tab.page, 'rejected')
      await Bun.sleep(1500)
      const rejections = await tab.page.evaluate(() => Reflect.get(window, 'rejections'))
      await tab.close()

      expect(tries).toHaveLength(1)
      expect(rejections).toEqual(['RangeError: rejected boom'])
    })
  })

  test('the test stand and a disabled route: the tab sends nothing, the logger prints', async () => {
    const tabs = await Promise.all([openTab({ host: '127.0.0.1' }), openTab({ path: '/check/a' })])
    for (const { page } of tabs) for (const scenario of ['rejected', 'logged', 'console']) await play(page, scenario)
    await Promise.all(tabs.map(({ events }) => events(0, 1000)))
    await Promise.all(tabs.map(({ close }) => close()))

    for (const { printed, envelopes } of tabs) {
      expect(envelopes()).toEqual([])
      expect(printed.filter((line) => line.startsWith('[fixture]'))).toEqual([
        expect.stringMatching(/^\[fixture\] save failed .*quota exceeded/u),
      ])
    }
  })

  test('a value that throws when read brings down neither the writer nor the reporter', async () => {
    const tab = await openTab()
    await play(tab.page, 'hostile')
    const survived = await tab.page.evaluate(() => Reflect.get(window, 'survived'))
    await play(tab.page, 'console')
    const events = await tab.events(4)
    await tab.close()

    expect(survived).toBe(true)
    expect(titlesOf(events).filter((title) => title === 'raw warning')).toHaveLength(1)
  })

  test('a value that writes to the console when read does not start a loop', async () => {
    const tab = await openTab()
    await play(tab.page, 'talking')
    await play(tab.page, 'console')
    const events = await tab.events(2)
    await tab.close()

    expect(titlesOf(events)).toEqual(['[fixture] talking', 'raw warning'])
  })

  test('the console: every line is printed once', async () => {
    const tab = await openTab()
    await play(tab.page, 'logged')
    await play(tab.page, 'console')
    await tab.close()

    expect(tab.printed.filter((line) => /^\[fixture\] save failed|^raw warning/u.test(line))).toEqual([
      expect.stringMatching(/^\[fixture\] save failed .*quota exceeded/u),
      'raw warning',
    ])
  })

  /* `importQuietly`: a file the page works without must not look to the guard and to Nuxt like one it needs. */
  describe('a file the page works without', () => {
    /** Holds the file of `importQuietly` until told. */
    async function withQuiet(before?: (page: Page) => unknown) {
      const { promise: released, resolve: release } = Promise.withResolvers<void>()
      const quietFile = await fileWith((source) => source.endsWith('app/quiet.ts'))
      const tab = await openTab({
        before: async (page) => {
          await page.route(`**/${quietFile}`, async (route) => {
            await released
            await route.abort()
          })
          await before?.(page)
        },
      })
      await play(tab.page, 'quiet')
      return { ...tab, release }
    }

    test('does not come: the tab is intact and nobody hears of it', async () => {
      const tab = await withQuiet()
      tab.release()
      await tab.page.waitForFunction(() => performance.getEntriesByName('quiet failed').length > 0)
      /* The guard's chunk check takes up to one and a half seconds: within that time it would have had its say. */
      await Bun.sleep(2000)
      await tab.close()

      expect(tab.failures).toEqual([])
      expect(tab.documents).toHaveLength(1)
    })

    test('чанк приложения, упавший в это же время, guard видит — один раз', async () => {
      const laterFile = await fileWith((source) => source.endsWith('app/later.ts'))
      let isDown = true
      const tab = await withQuiet((page) =>
        page.route(`**/${laterFile}`, (route) => (isDown ? route.abort() : route.continue())),
      )
      await tab.page.evaluate(`play('later')`)
      await tab.page.waitForTimeout(200)
      isDown = false
      for (let attempt = 0; tab.failures.length < 2 && attempt < 400; attempt += 1) await Bun.sleep(25)
      await tab.close()

      expect(tab.failures).toEqual(['vite:preloadError', 'not-stale'])
      expect(tab.documents).toHaveLength(1)
    })

    test('предзагрузка по ссылке, упавшая, пока он грузится, → вкладка цела: этой страницы никто не ждёт', async () => {
      const pageFile = await fileWith((source) => source.endsWith('app/pages/styled.vue'))
      const { promise: isProbed, resolve: probed } = Promise.withResolvers<undefined>()
      const tab = await withQuiet((page) =>
        page.route('**/_nuxt/*.js', async (route) => {
          /* Safari does not name the failed file, and the guard checks the entry file: that one must be missing too. */
          const isProbe = route.request().resourceType() === 'fetch'
          if (isProbe) probed(undefined)
          if (isProbe || route.request().url().endsWith(pageFile)) await route.fulfill({ status: 404, body: '' })
          else await route.fallback()
        }),
      )
      await tab.page.getByRole('link', { name: 'styled' }).hover()
      await isProbed
      /* The verdict is in, and a reload, had one been started, would have had time to happen. */
      await Bun.sleep(700)
      await tab.close()

      expect(tab.documents).toHaveLength(1)
    })

    test('стиль страницы, упавший, пока он грузится, → страница открывается без стиля, как обычно', async () => {
      const tab = await withQuiet((page) => page.route('**/*.css', (route) => route.abort()))
      await tab.page.getByRole('link', { name: 'styled' }).click()
      await tab.page.getByText('со стилем').waitFor({ timeout: 5000 })
      await tab.close()

      expect(tab.documents).toHaveLength(1)
    })
  })
})
