import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, type Page, chromium } from 'playwright-core'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { type FakeSentry, type SentryEvent, startFakeSentry } from './helpers/fake-sentry.ts'
import { originalPlace, runningScripts, shownPlace, uploadedScripts } from './helpers/maps.ts'
import { BOT, BOT_URL, LAUNCH, PRIVATE_TEXT, SIGNATURE } from './helpers/secrets.ts'
import { flushSdk, play, sdkReady } from './helpers/tab.ts'

/* A consumer's production build under Bun: what actually arrives in Sentry when the server or a tab fails.
   The package is in node_modules, and `@opentelemetry/api` is not visible to the project: the build must work
   without it. */

setDefaultTimeout(60_000)

let sentry: FakeSentry
let upstream: Bun.Server<undefined>
const upstreamRequests: Headers[] = []
let dir: string
let server: ReturnType<typeof spawnServer>
let url: string

beforeAll(async () => {
  sentry = startFakeSentry()
  upstream = Bun.serve({
    port: 0,
    fetch(request) {
      upstreamRequests.push(request.headers)
      return Response.json({ phone: 'BODY-SECRET' }, { status: 401 })
    },
  })
  dir = await installFixture()
  await buildFixture(dir, {
    FIXTURE_DSN: sentry.dsn,
    SENTRY_RELEASE: 'release-1',
    SENTRY_AUTH_TOKEN: 'sntrys_test',
    SENTRY_URL: sentry.url,
    SENTRY_DEFERRED_UPLOAD_FILE: join(dir, 'upload/sentry.json'),
  })
  server = spawnServer(dir, { UPSTREAM_URL: upstream.url.origin, INNER_SECRET: 'INNER-SECRET' })
  url = await listeningUrl(server)
})

afterAll(async () => {
  server?.kill()
  await Promise.all([server?.exited, upstream?.stop(true), sentry?.stop(), dir && removeFixture(dir)])
})

beforeEach(() => {
  sentry.takeEvents()
})

const get = (scenario: string, headers: Record<string, string> = {}) => fetch(`${url}/api/${scenario}`, { headers })

describe('встроенный скрипт', () => {
  test('номер выпуска — в разметке и ни в одном файле сборки: там он менял бы их имена на каждой выкатке', async () => {
    const assets = join(dir, '.output/public/_nuxt')
    const files = (await readdir(assets, { recursive: true })).filter((file) => file.endsWith('.js'))
    const texts = await Promise.all(files.map((file) => Bun.file(join(assets, file)).text()))
    const html = await (await fetch(url)).text()

    expect(files.filter((_file, index) => texts[index]!.includes('release-1'))).toEqual([])
    /* The SDK flags are substituted, so the bundler has dropped the tracing and debug printing code. */
    expect(files.filter((_file, index) => /__SENTRY_(?:TRACING|DEBUG)__/u.test(texts[index]!))).toEqual([])
    expect(html).toContain('"release":"release-1"')
  })

  test('стоит после кодировки страницы и раньше всего, что она грузит', async () => {
    const html = await (await fetch(url)).text()
    const order = ['<meta charset="utf-8">', 'sentry-early-beacon', 'type="importmap"', 'type="module"'].map((text) =>
      html.indexOf(text),
    )

    expect(order).not.toContain(-1)
    expect(order).toEqual(order.toSorted((left, right) => left - right))
  })
})

/** Events the server has sent by this moment. */
async function serverEvents(): Promise<SentryEvent[]> {
  const flushed = await fetch(`${url}/api/flush`, { method: 'POST' })
  expect(await flushed.json()).toEqual({ drained: true })
  return sentry.takeEvents()
}

/** The log of a server started with its own file instead of stderr. */
const readLog = () => Bun.file(join(dir, 'stderr.log')).text()

const errorsOf = (events: SentryEvent[]) =>
  events.map((event) => event.exception?.values.map(({ type, value }) => `${type}: ${value}`))

describe('ошибка сервера', () => {
  test('непойманная — одно событие с её настоящим типом, запросом, пользователем и IP клиента', async () => {
    const response = await get('boom?token=TOKEN-SECRET&page=2', { 'x-user': 'u1', 'x-forwarded-for': '203.0.113.50' })
    const events = await serverEvents()

    expect(response.status).toBe(500)
    expect(errorsOf(events)).toEqual([['TypeError: boom']])
    expect(events[0]).toMatchObject({
      release: 'release-1',
      tags: { source: 'nitro-error-hook' },
      exception: { values: [{ mechanism: { type: 'nitro', handled: false } }] },
      user: { id: 'u1', email: 'u1@example.com', username: 'Имя', ip_address: '203.0.113.50' },
      request: { method: 'GET', url: expect.stringContaining('/api/boom'), query_string: 'token=[Filtered]&page=2' },
    })
  })

  test('пользователь одного запроса не попадает в события другого', async () => {
    await Promise.all([get('boom', { 'x-user': 'u1' }), get('gateway')])
    const events = await serverEvents()

    expect(events).toHaveLength(2)
    for (const { exception, user } of events) {
      expect(user?.id).toBe(exception?.values.at(-1)?.type === 'TypeError' ? 'u1' : undefined)
    }
  })

  test('намеренный 5xx — с причиной и данными приложения', async () => {
    expect((await get('gateway')).status).toBe(502)
    const events = await serverEvents()

    expect(errorsOf(events)).toEqual([['RangeError: storage is down', 'HTTPError: gateway failed']])
    expect(events[0]?.extra).toMatchObject({ appData: { code: 'STORAGE' } })
  })

  test.each(['refuse', 'refuse-h3', 'refuse-cached', 'outage'])(
    'намеренный отказ и отсеянное фильтром проекта — не событие: %s',
    async (scenario) => {
      const response = await get(scenario)

      expect(response.ok).toBe(false)
      expect(await serverEvents()).toEqual([])
    },
  )

  test.each([
    ['thrown-text', 'Error: thrown text'],
    ['thrown-nothing', 'HTTPError: HTTPError 500'],
  ])('брошено не исключение — событие всё равно одно: %s', async (scenario, title) => {
    await get(scenario)
    const events = await serverEvents()

    expect(errorsOf(events)).toEqual([[title]])
    expect(events[0]?.exception?.values[0]?.mechanism).not.toMatchObject({ synthetic: true })
  })

  test.each([
    ['rejection', 'RangeError: detached'],
    ['rejection-text', 'detached text'],
  ])('отклонённый промис, который никто не ждёт, — одно событие: %s', async (scenario, text) => {
    await get(scenario)
    expect(errorsOf(await serverEvents())).toEqual([[expect.stringContaining(text)]])
  })

  test('одинаковые ошибки не склеиваются: счётчик issue настоящий', async () => {
    await get('repeated')
    expect(errorsOf(await serverEvents())).toEqual(Array.from({ length: 3 }, () => ['Error: same']))
  })

  test('системная ошибка сохраняет путь', async () => {
    await get('enoent')
    expect(errorsOf(await serverEvents())).toEqual([[expect.stringContaining('/definitely/missing.txt')]])
  })
})

test.each(['upstream', 'upstream-cached', 'upstream-logged', 'upstream-rethrown'])(
  'чужой 401 от внешнего API — одно событие, без тела ответа и без query: %s',
  async (scenario) => {
    const seen = sentry.envelopes.length
    await get(scenario)
    const events = await serverEvents()

    expect(errorsOf(events)).toEqual([[`FetchError: [POST] "${upstream.url.origin}/v1/token": 401 Unauthorized`]])
    expect(sentry.envelopes.slice(seen).join('\n')).not.toMatch(/(?:BODY|QUERY)-SECRET/u)
  },
)

test('в Sentry — ни тел, ни секретов, ни сессий запросов, ни спанов; наружу — без заголовков трассировки', async () => {
  const seen = sentry.envelopes.length
  upstreamRequests.length = 0
  await fetch(`${url}/api/echo?token=TOKEN-SECRET`, {
    method: 'POST',
    headers: { cookie: 'session=COOKIE-SECRET; theme=dark', authorization: 'Bearer HEADER-SECRET' },
    body: JSON.stringify({ password: 'BODY-SECRET' }),
  })
  const events = await serverEvents()
  const wire = sentry.envelopes.slice(seen).join('\n')
  const echo = events.find(({ exception }) => exception?.values[0]?.value === 'echo')

  expect(events).toHaveLength(2)
  expect(new Set(errorsOf(events).flat())).toEqual(new Set(['Error: echo', 'Error: inner server']))
  expect(echo?.request).toMatchObject({
    method: 'POST',
    headers: { cookie: '[Filtered]', authorization: '[Filtered]' },
  })
  expect(wire).not.toMatch(/(?:TOKEN|COOKIE|HEADER|BODY|INNER)-SECRET/u)
  expect(wire).not.toMatch(/"type":"(?:sessions|transaction|span)"/u)
  /* A request via node:http leaves a breadcrumb, its address without the query; `fetch` writes no breadcrumbs. */
  expect(echo?.breadcrumbs).toMatchObject([{ category: 'http', data: { url: `${upstream.url.origin}/orders` } }])
  expect(upstreamRequests).toHaveLength(2)
  expect(
    upstreamRequests.flatMap((headers) =>
      ['sentry-trace', 'baggage', 'traceparent'].filter((name) => headers.has(name)),
    ),
  ).toEqual([])
})

describe('запрос к боту не прошёл: ни токена, ни query', () => {
  let loud: ReturnType<typeof spawnServer>
  let loudUrl: string

  beforeAll(async () => {
    loud = spawnServer(dir, { BOT_URL }, Bun.file(join(dir, 'stderr.log')))
    loudUrl = await listeningUrl(loud)
  })
  afterAll(async () => {
    loud?.kill()
    await loud?.exited
  })

  /** One scenario: what arrived in Sentry and what the server wrote to the log. */
  async function outcomeOf(scenario: string) {
    const [seen, written] = [sentry.envelopes.length, (await readLog()).length]
    await fetch(`${loudUrl}/api/${scenario}`)
    await fetch(`${loudUrl}/api/flush`, { method: 'POST' })
    return {
      events: sentry.takeEvents(),
      wire: sentry.envelopes.slice(seen).join('\n'),
      log: (await readLog()).slice(written),
    }
  }

  test.each(['fetch-logged', 'fetch-field', 'ofetch-logged', 'ofetch-field'])(
    'через логгер — ни в событии, ни в журнале, а хост и метод видны: %s',
    async (scenario) => {
      const { events, wire, log } = await outcomeOf(scenario)

      expect(events).toHaveLength(1)
      for (const text of [wire, log]) {
        expect(text).toContain('http://127.0.0.1:9/bot[Filtered]/sendMessage')
        expect(text).not.toContain(BOT)
        expect(text).not.toMatch(new RegExp(`chat_id|${PRIVATE_TEXT}`, 'u'))
      }
    },
  )

  test.each(['fetch-thrown', 'ofetch-thrown'])(
    'брошено из обработчика, печатает сам h3 — ни в событии, ни в журнале: %s',
    async (scenario) => {
      const { events, wire, log } = await outcomeOf(scenario)

      expect(events).toHaveLength(1)
      expect(log).toContain('http://127.0.0.1:9/bot[Filtered]/sendMessage')
      for (const text of [wire, log]) {
        expect(text).not.toContain(BOT)
        expect(text).not.toMatch(new RegExp(`chat_id|${PRIVATE_TEXT}`, 'u'))
      }
    },
  )

  test('необработанный отказ промиса — одна запись в журнале и одно событие', async () => {
    const { events, log } = await outcomeOf('rejection')
    expect(events).toHaveLength(1)
    expect(log.trimEnd().split('\n')).toEqual([expect.stringMatching(/^\[unhandledRejection\] RangeError: detached/u)])
  })

  test('чужая печать мимо логгера: одна запись — одна строка, без секретов, подстановки на месте', async () => {
    const { events, wire, log } = await outcomeOf('library')
    const lines = log.trimEnd().split('\n')

    expect(lines).toEqual([
      expect.stringMatching(/^# SERVER_ERROR: {2}error: вход не удался\\n .*password: "\[Filtered\]".*\\n at library/u),
      'шаг 2 из 3',
      String.raw`таблица\n строка { id: 7, deep: { list: [ 1, 2 ] } }`,
    ])
    expect(errorsOf(events)).toContainEqual(['Error: вход не удался'])
    expect(wire).not.toContain('LIBRARY-SECRET')
  })
})

describe('строки сервера', () => {
  test('logger.warn — issue с причиной в заголовке и стеком, info — крошка к нему', async () => {
    await get('log')
    const events = await serverEvents()

    expect(events).toMatchObject([
      {
        message: '[fixture] queue is slow: timeout 5s',
        level: 'warning',
        tags: { source: 'fixture' },
        threads: { values: [{ stacktrace: { frames: expect.any(Array) } }] },
      },
    ])
    expect(events[0]?.exception).toBeUndefined()
    expect(events[0]?.breadcrumbs?.filter(({ category }) => category === 'fixture')).toMatchObject([
      { message: 'step', level: 'info', data: { args: [{ id: 7 }] } },
      { message: '[fixture] queue is slow: timeout 5s', level: 'warning' },
    ])
  })

  test('чужая строка консоли — тоже issue', async () => {
    await get('console')
    expect(errorsOf(await serverEvents())).toEqual([['console.error: raw line 42']])
  })
})

test.each([
  ['при загрузке библиотеки', 'library', 'RangeError: crash at library'],
  ['при импорте модуля проекта', 'import', 'RangeError: crash at import'],
  ['в плагине Nitro', 'plugin', 'RangeError: crash at plugin'],
])('падение при старте %s доходит до Sentry одним событием, процесс выходит с ошибкой', async (_name, crash, title) => {
  const crashed = spawnServer(dir, { CRASH: crash })

  expect(await crashed.exited).not.toBe(0)
  expect(errorsOf(sentry.takeEvents())).toEqual([[title]])
})

describe('туннель', () => {
  const ENVELOPE = '{"dsn":"named"}\n{"type":"event"}\n{"message":"из браузера"}\n'
  const HEADERS = { 'x-user': 'u7', 'x-forwarded-for': '203.0.113.7' }

  test('пересылает событие и вписывает пользователя и его IP', async () => {
    const response = await fetch(`${url}/api/sentry-tunnel`, { method: 'POST', body: ENVELOPE, headers: HEADERS })

    expect(await response.json()).toEqual({ status: 200 })
    expect(sentry.takeEvents()).toEqual([
      {
        message: 'из браузера',
        user: { id: 'u7', email: 'u7@example.com', username: 'Имя', ip_address: '203.0.113.7' },
      },
    ])
  })

  test.each<[string, () => BodyInit]>([
    ['больше 4 МиБ', () => ENVELOPE.padEnd(4 * 1024 * 1024 + 1)],
    /* Via TransformStream: the Bun client knows the length of a Blob's own stream and declares it. */
    ['без объявленной длины', () => new Blob([ENVELOPE]).stream().pipeThrough(new TransformStream())],
  ])('тело %s — 413, и в Sentry не уходит ничего', async (_name, body) => {
    const seen = sentry.envelopes.length
    const response = await fetch(`${url}/api/sentry-tunnel`, { method: 'POST', body: body() })

    expect(response.status).toBe(413)
    expect(sentry.envelopes).toHaveLength(seen)
  })

  test('пустое тело — 400', async () => {
    expect((await fetch(`${url}/api/sentry-tunnel`, { method: 'POST' })).status).toBe(400)
  })

  test.each<[string, Record<string, string | undefined>]>([
    ['SENTRY_DISABLED=1', { SENTRY_DISABLED: '1' }],
    ['образ запущен руками, вне кластера', { KUBERNETES_SERVICE_HOST: undefined }],
    ['дорожка с тестами', { HOSTSTACK_DB_BASE: 'my_app' }],
    ['NODE_ENV=test', { NODE_ENV: 'test' }],
  ])('тестовый стенд молчит: ни своих событий, ни пересылки — %s', async (_name, env) => {
    const quiet = spawnServer(dir, env)
    const origin = await listeningUrl(quiet)
    const failed = await fetch(`${origin}/api/boom`)
    const tunnelled = await fetch(`${origin}/api/sentry-tunnel`, { method: 'POST', body: ENVELOPE })
    quiet.kill()
    await quiet.exited

    expect([failed.status, tunnelled.status]).toEqual([500, 204])
    expect(sentry.takeEvents()).toEqual([])
  })

  test('вне кластера Sentry выключен не молча: в журнале сказано, чем его включить, и это включает', async () => {
    const local = spawnServer(dir, { KUBERNETES_SERVICE_HOST: undefined })
    let output = ''
    for await (const chunk of local.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk
      if (output.includes('Listening on')) break
    }
    local.kill()
    await local.exited
    expect(output).toContain('Включить: SENTRY_DISABLED=0')

    const asked = spawnServer(dir, { KUBERNETES_SERVICE_HOST: undefined, SENTRY_DISABLED: '0' })
    const origin = await listeningUrl(asked)
    await fetch(`${origin}/api/boom`)
    await fetch(`${origin}/api/flush`, { method: 'POST' })
    asked.kill()
    await asked.exited
    expect(errorsOf(sentry.takeEvents())).toEqual([['TypeError: boom']])
  })
})

describe('карты исходников', () => {
  const manifest = () => join(dir, 'upload/sentry.json')

  /* The build does not wait for the uploader. */
  beforeAll(async () => {
    while (!(await Bun.file(`${manifest()}.exit`).exists())) await Bun.sleep(50)
  })

  test('загружены отдельным процессом, браузера и сервера, а в образ и на CDN не попали', async () => {
    const [exit, log, pid] = await Promise.all(
      ['exit', 'log', 'pid'].map((name) => Bun.file(`${manifest()}.${name}`).text()),
    )

    expect(exit).toBe('0\n')
    expect(pid).toMatch(/^\d+\n$/u)
    expect(log).toMatch(/браузер: файлов \d+, карт загружено [1-9]/u)
    expect(log).toMatch(/сервер: файлов \d+, карт загружено [1-9]/u)
    expect(await Bun.file(manifest()).json()).toEqual({
      version: 1,
      org: 'example-org',
      project: 'fixture',
      release: { name: 'release-1', setCommits: { auto: true, ignoreMissing: true }, deploy: { env: 'production' } },
      url: sentry.url,
      dirs: [join(dir, '.nuxt/dist/client')],
      serverDir: join(dir, '.nuxt/dist/server-maps'),
    })
    const output = await readdir(join(dir, '.output'), { recursive: true })
    expect(output.filter((file) => file.includes('.map'))).toEqual([])
    expect([...(await runningScripts(dir)).values()].filter((text) => text.includes('sourceMappingURL='))).toEqual([])
  })

  /* The CLI adds a line of its own to a script whose id it does not find, and all places move by one. */
  test('загружены ровно те файлы, что работают', async () => {
    const running = await runningScripts(dir)
    const uploaded = uploadedScripts(sentry)

    expect([...running.values()].filter((text) => text.includes('instrument.server.mjs'))).toHaveLength(1)
    expect(uploaded.size).toBeGreaterThan(20)
    /* The place in the chunk Nuxt adds a line to is checked below, in the browser. */
    expect([...running.values()].find((text) => text.includes('detached boom'))).toStartWith('//# allFunctions')
    for (const [id, text] of uploaded) expect(text).toBe(running.get(id)!)
  })

  test('ошибка сервера показана строкой исходника', async () => {
    await get('boom')
    const [event] = await serverEvents()

    expect(shownPlace(sentry, event!)).toEqual({
      file: expect.stringMatching(/server\/api\/\[scenario\]\.get\.ts$/u),
      text: "throw new TypeError('boom')",
    })
  })

  test.each([
    [
      'входа, который встаёт до приложения',
      'instrument.server.mjs',
      'SENTRY_DSN — не DSN',
      /runtime\/utils\/dsn\.ts$/u,
    ],
    /* Its first lines are written by the build, not by a source. */
    ['главного файла', 'index.mjs', 'crashAt("import")', /server\/plugins\/00\.crash\.ts$/u],
  ])('карта %s показывает на свои строки', async (_name, name, text, file) => {
    const code = await Bun.file(join(dir, '.output/server', name)).text()
    const lines = code.split('\n')
    const line = lines.findIndex((item) => item.includes(text))
    const id = /sentry-dbid-(?<id>[\da-f-]{36})/u.exec(code)!.groups!.id!

    expect(originalPlace(sentry, id, line + 1, lines[line]!.search(/\S/u) + 1)).toEqual({
      file: expect.stringMatching(file),
      text: expect.stringContaining(text.replaceAll('"', "'")),
    })
  })
})

describe('браузер', () => {
  /* Browser Sentry stays silent on localhost, so the page is opened under another name. */
  const HOST = 'app.example.test'
  let browser: Browser
  let origin: string

  beforeAll(async () => {
    browser = await chromium.launch({
      args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`],
    })
    origin = `http://${HOST}:${new URL(url).port}`
  })
  afterAll(() => browser?.close())

  async function newPage(): Promise<Page> {
    const extraHTTPHeaders = { 'x-user': 'u9', 'x-forwarded-for': '203.0.113.9' }
    const context = await browser.newContext({ extraHTTPHeaders })
    return await context.newPage()
  }

  async function open(path = '/', base = origin): Promise<Page> {
    const page = await newPage()
    await page.goto(base + path)
    await page.getByRole('button').waitFor()
    /* Here: what the SDK itself sends; what happened before it is in late-sdk.test.ts. */
    await sdkReady(page)
    return page
  }

  test('ошибка обработчика Vue — одно событие с пользователем, IP и релизом', async () => {
    const page = await open('/?page=2')
    await page.getByRole('button').click()
    const events = await eventsOf(page)

    expect(errorsOf(events)).toEqual([['TypeError: click boom']])
    expect(events[0]).toMatchObject({
      release: 'release-1',
      user: { id: 'u9', email: 'u9@example.com', username: 'Имя', ip_address: '203.0.113.9' },
      request: { url: `${origin}/?page=2` },
    })
  })

  test.each([
    ['detached', 'RangeError: detached boom'],
    ['console', 'console.warn: raw warning'],
  ])('%s — одно событие', async (scenario, title) => {
    const page = await open()
    await play(page, scenario)
    expect(errorsOf(await eventsOf(page))).toEqual([[title]])
  })

  test('ошибка в чанке показана строкой исходника', async () => {
    const page = await open()
    await play(page, 'detached')
    const [event] = await eventsOf(page)

    expect(shownPlace(sentry, event!)).toEqual({
      file: expect.stringMatching(/app\/scenarios\.ts$/u),
      text: "throw new RangeError('detached boom')",
    })
  })

  test('logger.error — issue с причиной в заголовке', async () => {
    const page = await open()
    await play(page, 'logged')
    expect(await eventsOf(page)).toMatchObject([
      { message: '[fixture] save failed: quota exceeded', level: 'error', tags: { source: 'fixture' } },
    ])
  })

  test('шум из списков пакета и проекта и чужой скрипт на странице — не события', async () => {
    const page = await open()
    await page.route('**/unreachable', (route) => route.abort())
    await play(page, 'noise')
    await page.addScriptTag({ content: 'void Promise.reject(new Error("вставлено браузером"))' })
    /* Whatever way it runs its code later, none of our frames may get into the stack. */
    await page.addScriptTag({
      content: `
        setTimeout(() => { throw new Error('foreign timeout') }, 0)
        requestAnimationFrame(() => { throw new Error('foreign frame') })
        const id = setInterval(() => { clearInterval(id); throw new Error('foreign interval') }, 1)
        addEventListener('foreign', () => { throw new Error('foreign handler') })
        dispatchEvent(new Event('foreign'))`,
    })
    await page.waitForTimeout(300)
    expect(await eventsOf(page)).toEqual([])
  })

  test('текст сетевой ошибки у приложения остаётся нативным: по нему её узнают', async () => {
    const page = await open()
    await page.route('**/unreachable', (route) => route.abort())
    const text = await page.evaluate(() => fetch('/unreachable').catch(String))
    await page.context().close()

    expect(text).toBe('TypeError: Failed to fetch')
  })

  test('чанк не загрузился, а вкладка жива: одно событие на причину, рабочая вкладка — только крошка', async () => {
    const page = await open()
    await page.evaluate(() => {
      const error = new TypeError('Failed to fetch dynamically imported module: https://cdn.example.com/x.js')
      const alive = { reason: 'not-stale', error, probes: ['200'], buildId: 'b1' }
      const exhausted = { reason: 'circuit-breaker', error, probes: ['404'], buildId: 'b1', attempts: 4, windowMs: 1 }
      /* The repeat is not consecutive: the SDK itself would also filter out identical consecutive events. */
      for (const detail of [alive, exhausted, { reason: 'cooldown', error, buildId: 'b1' }, exhausted]) {
        dispatchEvent(new CustomEvent('app:chunk-reload-blocked', { detail }))
      }
    })
    const events = await eventsOf(page)
    const report = (reason: string) => events.find(({ tags }) => tags?.['chunk.reason'] === reason)

    expect(events).toHaveLength(2)
    expect(report('cooldown')).toMatchObject({
      message: 'Чанк не загрузился сразу после перезагрузки',
      fingerprint: ['chunk-reload-blocked', 'cooldown'],
    })
    expect(report('circuit-breaker')).toMatchObject({
      message: 'Чанк не загрузился, перезагрузки исчерпаны',
      level: 'error',
      fingerprint: ['chunk-reload-blocked', 'circuit-breaker'],
      tags: { 'chunk.error': 'Failed to fetch dynamically imported module: https://cdn.example.com/x.js' },
      contexts: { chunk: { attempts: 4, probes: ['404'], error: { name: 'TypeError' } } },
    })
    const crumbs = report('circuit-breaker')?.breadcrumbs
    expect(crumbs?.filter(({ category }) => category === 'chunk-reload')).toMatchObject([
      { level: 'warning', data: { probes: ['200'], buildId: 'b1' } },
    ])
  })

  test('приложение не поднялось: отчёт уходит без SDK', async () => {
    const page = await newPage()
    await page.route('**/_nuxt/*.js', (route) => route.abort())
    await page.goto(origin)
    await page.evaluate(() => {
      const detail = { reason: 'load-timeout', stage: 'network', host: 'cdn.example.com', timeoutMs: 45_000 }
      dispatchEvent(new CustomEvent('app:load-timeout', { detail }))
    })
    const events = await eventsOf(page)

    expect(events.filter(({ fingerprint }) => fingerprint?.[0] === 'app-load-timeout')).toMatchObject([
      {
        message: 'Приложение не загрузилось за 45 с: не пришли ресурсы (cdn.example.com)',
        release: 'release-1',
        user: { id: 'u9' },
      },
    ])
  })

  test('фрагмент, с которым Telegram открыл страницу, не уходит ни в одном конверте; путь и query на месте', async () => {
    const seen = sentry.envelopes.length
    const page = await open(`/?page=2${LAUNCH}`)
    await play(page, 'detached')
    await page.evaluate(() => {
      const detail = { reason: 'load-timeout', stage: 'boot', timeoutMs: 45_000, url: location.href }
      dispatchEvent(new CustomEvent('app:load-timeout', { detail }))
    })
    await page.getByRole('link', { name: 'other' }).click()
    await page.waitForURL('**/other')
    await play(page, 'logged')
    const events = await eventsOf(page)
    const wire = sentry.envelopes.slice(seen).join('\n')
    const byUrl = (path: string) => events.filter(({ request }) => request?.url === origin + path)

    expect(events).toHaveLength(3)
    expect(byUrl('/?page=2')).toHaveLength(2)
    expect(byUrl('/?page=2').map(({ contexts }) => contexts?.load?.url)).toContain(`${origin}/?page=2`)
    expect(byUrl('/other')[0]?.breadcrumbs).toContainEqual(
      expect.objectContaining({ category: 'navigation', data: { from: '/?page=2', to: '/other' } }),
    )
    expect(wire).not.toMatch(new RegExp(`tgWebApp|${SIGNATURE}|${PRIVATE_TEXT}`, 'u'))
  })

  test('отметка сеанса — одна на загрузку страницы, а не на каждую смену адреса', async () => {
    const seen = sentry.envelopes.length
    const page = await open()
    const marks = () => sentry.envelopes.slice(seen).filter((envelope) => envelope.includes('"type":"session"')).length
    /* The SDK sends it when the tab becomes free. */
    for (let attempt = 0; marks() === 0 && attempt < 100; attempt += 1) {
      await Bun.sleep(50)
    }
    await page.evaluate(() => {
      for (const query of ['?q=a', '?q=ab', '?q=ab&page=2']) history.pushState(history.state, '', query)
    })
    await page.getByRole('link', { name: 'other' }).click()
    await page.waitForURL('**/other')
    await eventsOf(page)

    expect(marks()).toBe(1)
  })

  test('отключённый маршрут молчит, и переход внутри приложения этого не меняет', async () => {
    const page = await open('/check/a')
    await page.getByRole('link', { name: 'other' }).click()
    await page.getByRole('button').click()
    await play(page, 'logged')
    await page.evaluate(() => {
      dispatchEvent(new CustomEvent('app:load-timeout', { detail: { stage: 'boot', timeoutMs: 45_000 } }))
    })
    expect(await eventsOf(page)).toEqual([])
  })

  test('документ, открытый на обычном пути, шлёт отчёты и после перехода на отключённый', async () => {
    const page = await open('/')
    await page.getByRole('link', { name: 'check' }).click()
    await page.getByRole('button').click()
    expect(errorsOf(await eventsOf(page))).toEqual([['TypeError: click boom']])
  })

  test('на localhost браузер молчит: это тестовый стенд', async () => {
    const page = await open('/', url)
    await page.getByRole('button').click()
    expect(await eventsOf(page)).toEqual([])
  })

  test('в чанках нет трассировки, replay и виджета отзывов', async () => {
    const chunks = join(dir, '.output/public/_nuxt')
    const files = (await readdir(chunks)).filter((name) => name.endsWith('.js'))
    const code = (await Promise.all(files.map((name) => Bun.file(join(chunks, name)).text()))).join('\n')
    /* Integration names survive minification: they are strings. */
    const names = ['BrowserTracing', 'Replay', 'ReplayCanvas', 'Feedback', 'BrowserProfiling', 'CaptureConsole']

    expect(names.filter((name) => new RegExp(`["'\`]${name}["'\`]`, 'u').test(code))).toEqual(['CaptureConsole'])
  })
})

/** Everything the tab has sent. A marker report goes last: once it has arrived, so has the rest. */
async function eventsOf(page: Page): Promise<SentryEvent[]> {
  await flushSdk(page)
  await page.evaluate(() => {
    navigator.sendBeacon('/api/sentry-tunnel', '{"dsn":"named"}\n{"type":"event"}\n{"message":"end"}\n')
  })
  const events = await sentry.eventsBefore('end')
  await page.context().close()
  return events
}
