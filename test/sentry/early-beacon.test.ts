import { describe, expect, test } from 'bun:test'

import { parse } from 'acorn'

import type { ChunkReloadBlockedEventDetail, LoadTimeoutDetail } from '../../src/deploy-guard/events.ts'
import { buildEarlyBeaconScript } from '../../src/sentry/build/early-beacon.ts'
import { eventOf, openDocument as open, OPTIONS, PAGE } from './helpers/beacon.ts'
import { LAUNCH, PRIVATE_TEXT, SIGNATURE } from './helpers/secrets.ts'

const UNSUPPORTED: ChunkReloadBlockedEventDetail = { reason: 'unsupported-browser', missing: 'importmap' }
const LOAD_TIMEOUT: LoadTimeoutDetail = {
  reason: 'load-timeout',
  timeoutMs: 45_000,
  visibleMs: 45_200,
  hiddenMs: 800,
  elapsedMs: 46_000,
  url: PAGE,
  stage: 'boot',
  readyState: 'complete',
  online: true,
  pending: [],
  pendingCount: 0,
  criticalCount: 3,
  vueMounted: false,
  domContentLoaded: false,
  errors: [{ message: 'сбой старта', source: 'app.example.com/_nuxt/a.js:1:2' }],
}

test('конверт: DSN в заголовке, событие с релизом, адресом и браузером', () => {
  const page = open()
  page.chunk(UNSUPPORTED)
  const [url, { body, ...how }] = page.fetchMock.mock.calls[0]!
  const [header, item] = body.split('\n').map((line): unknown => JSON.parse(line))
  const event = eventOf(body)

  expect(url).toBe('/api/sentry-tunnel')
  /* It outlives the page. */
  expect(how).toEqual({ method: 'POST', keepalive: true })
  expect(header).toEqual({ event_id: event.event_id, sent_at: expect.any(String), dsn: OPTIONS.dsn })
  expect(item).toEqual({ type: 'event' })
  expect(event.event_id).toMatch(/^[0-9a-f]{32}$/)
  expect(event).toMatchObject({
    platform: 'javascript',
    environment: 'production',
    release: 'a1b2c3d',
    request: { url: PAGE, headers: { 'User-Agent': 'Старый браузер' } },
    sdk: { name: 'nuxt-stack.early-beacon', version: '1.0.0' },
  })
})

describe('исходы', () => {
  /* The title, fingerprint and tags are what Sentry uses to recognize already existing issues. */
  test('браузер без import maps', () => {
    const page = open()
    page.chunk(UNSUPPORTED)

    expect(page.events()).toMatchObject([
      {
        message: 'Браузер без import maps',
        level: 'warning',
        fingerprint: ['chunk-reload-blocked', 'unsupported-browser'],
        tags: { 'chunk.reason': 'unsupported-browser', 'chunk.missing': 'importmap' },
      },
    ])
  })

  test('страница не загрузилась и после автоповтора: ошибка — в теге и в контексте', () => {
    const page = open()
    const error = new TypeError(`Failed to fetch\n  module ${'x'.repeat(183)}😀`)
    page.chunk({ reason: 'retry-failed', kind: 'chunk', error })
    page.chunk({ reason: 'retry-failed', kind: 'entry', url: 'https://cdn.example.com/_nuxt/entry.js' })
    const [chunk, entry] = page.events()

    expect(chunk).toMatchObject({
      message: 'Страница не загрузилась и после перезагрузки',
      level: 'error',
      fingerprint: ['chunk-reload-blocked', 'retry-failed', 'chunk'],
      contexts: { chunk: { error: { name: 'TypeError', message: error.message, stack: expect.any(String) } } },
    })
    expect(chunk?.tags).toEqual({
      'chunk.reason': 'retry-failed',
      'chunk.kind': 'chunk',
      /* 200 characters is the tag limit; half an emoji would make the event unreadable for the server. */
      'chunk.error': `Failed to fetch module ${'x'.repeat(177)}`,
    })
    expect(entry).toMatchObject({
      fingerprint: ['chunk-reload-blocked', 'retry-failed', 'entry'],
      contexts: { chunk: { url: 'https://cdn.example.com/_nuxt/entry.js' } },
    })
  })

  test('приложение не загрузилось: стадия и хост зависшего ресурса разводят issue', () => {
    const page = open()
    page.timeout(LOAD_TIMEOUT)
    page.timeout({ ...LOAD_TIMEOUT, stage: 'network', host: 'cdn.example.com', kind: 'entry', pendingCount: 1 })
    const [boot, network] = page.events()

    expect(boot).toMatchObject({
      message: 'Приложение не загрузилось за 45 с: сбой при старте',
      level: 'error',
      fingerprint: ['app-load-timeout', 'boot'],
      contexts: { load: { ...LOAD_TIMEOUT } },
    })
    expect(boot?.tags).toEqual({
      'load.timeoutMs': '45000',
      'load.visibleMs': '45200',
      'load.hiddenMs': '800',
      'load.elapsedMs': '46000',
      'load.stage': 'boot',
      'load.readyState': 'complete',
      'load.online': 'true',
      'load.vueMounted': 'false',
      'load.domContentLoaded': 'false',
      'load.pendingCount': '0',
    })
    expect(network).toMatchObject({
      message: 'Приложение не загрузилось за 45 с: не пришли ресурсы (cdn.example.com)',
      fingerprint: ['app-load-timeout', 'network', 'cdn.example.com'],
      tags: { 'load.host': 'cdn.example.com', 'load.kind': 'entry' },
    })
  })

  test('упавший чанк живой вкладки — раз на причину, а рабочая вкладка — только крошка', () => {
    const page = open()
    const error = new TypeError('Failed to fetch dynamically imported module')
    const cooldown: ChunkReloadBlockedEventDetail = { reason: 'cooldown', error, buildId: 'b1' }
    const alive: ChunkReloadBlockedEventDetail = { reason: 'not-stale', error, probes: [], buildId: 'b1' }
    for (const detail of [alive, alive, cooldown, cooldown]) page.chunk(detail)

    expect(page.events()).toMatchObject([
      {
        message: 'Чанк не загрузился сразу после перезагрузки',
        level: 'error',
        fingerprint: ['chunk-reload-blocked', 'cooldown'],
        tags: { 'chunk.reason': 'cooldown', 'chunk.error': error.message },
        contexts: { chunk: { buildId: 'b1' } },
        breadcrumbs: [{ category: 'chunk-reload', data: { error: error.message, buildId: 'b1' } }],
      },
    ])
    expect(page.events()[0]?.breadcrumbs).toHaveLength(1)
  })
})

test('фрагмент адреса не уходит: в нём строка запуска Mini App', () => {
  const page = open({}, { page: PAGE + LAUNCH })
  const error = new Error(`Page not found: /old${LAUNCH}`)
  page.chunk({ reason: 'retry-failed', kind: 'entry', error, url: `https://cdn.example.com/e.js${LAUNCH}` })
  page.timeout({ ...LOAD_TIMEOUT, url: PAGE + LAUNCH, errors: [{ message: `redirect=${encodeURIComponent(LAUNCH)}` }] })
  const [chunk, timeout] = page.events()

  expect(chunk).toMatchObject({
    request: { url: PAGE },
    tags: { 'chunk.error': 'Page not found: /old' },
    contexts: { chunk: { url: 'https://cdn.example.com/e.js', error: { message: 'Page not found: /old' } } },
  })
  expect(timeout).toMatchObject({
    request: { url: PAGE },
    contexts: { load: { url: PAGE, errors: [{ message: 'redirect=%23tgWebAppData=[Filtered]' }] } },
  })
  expect(JSON.stringify(page.fetchMock.mock.calls)).not.toMatch(new RegExp(`${SIGNATURE}|${PRIVATE_TEXT}`, 'u'))
})

/* A store refuses an event over a megabyte. */
test('длинный текст обрезан — после чистки, а не до: половину секрета правило уже не узнало бы', () => {
  const page = open()
  const image = `data:image/png;base64,${'A'.repeat(200_000)}`
  const start = 'x'.repeat(4978)
  for (const message of [image, `${start}postgresql://app:${PRIVATE_TEXT}@db/app`, `${'x'.repeat(4999)}😀`]) {
    page.sender!.event({ message })
  }

  /* The last one comes out without the half of an emoji: with it the event is unreadable for the server. */
  expect(page.events().map(({ message }) => message)).toEqual([
    image.slice(0, 5000),
    `${start}postgresql://app:[Filt`,
    'x'.repeat(4999),
  ])
})

test('arguments that weigh more than a store takes do not take the event with them', () => {
  const page = open()
  page.sender!.event({ message: 'light', extra: { args: ['x'.repeat(5000)] } })
  page.sender!.event({ message: 'heavy', extra: { args: Array.from({ length: 1000 }, () => 'ж'.repeat(5000)) } })

  expect(page.events().map(({ message, extra }) => [message, extra !== undefined])).toEqual([
    ['light', true],
    ['heavy', false],
  ])
})

describe('где скрипт молчит', () => {
  test.each(['http://localhost:3000/', 'http://127.0.0.1/', 'http://[::1]:3000/'])('тестовый стенд %s', (page) => {
    const tab = open({}, { page })
    tab.chunk(UNSUPPORTED)
    tab.timeout(LOAD_TIMEOUT)
    expect(tab.events()).toEqual([])
  })

  test('the server of Google that reads a page aloud, and not the phone it reads for', () => {
    const phone =
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
    const [robot, person] = [`${phone} (compatible; Google-Read-Aloud)`, phone].map((userAgent) =>
      open({}, { userAgent }),
    )
    robot!.chunk(UNSUPPORTED)
    person!.chunk(UNSUPPORTED)

    expect([robot!.events().length, person!.events().length]).toEqual([0, 1])
    /* The application takes a document without a sender for a silent one. */
    expect(robot!.sender).toBeUndefined()
  })

  test('отключённый маршрут — и только он', () => {
    const disabledRoutes = ['^/check(?:/[\\s\\S]*)?$']
    const [disabled, enabled] = ['/check/a', '/checkout'].map((path) =>
      open({ disabledRoutes }, { page: `https://app.example.com${path}` }),
    )
    disabled!.chunk(UNSUPPORTED)
    enabled!.chunk(UNSUPPORTED)

    expect([disabled!.events().length, enabled!.events().length]).toEqual([0, 1])
  })
})

describe('the way to the tunnel', () => {
  const refused = () => Promise.reject(new TypeError('Failed to fetch'))
  const settle = () => Bun.sleep(5)

  test('refused: not sent again, a page that is being left would send it twice', async () => {
    const page = open({}, { answer: refused })
    page.chunk(UNSUPPORTED)
    await settle()

    expect(page.events()).toHaveLength(1)
  })

  test('requests that outlive the page get 64 KB together, by bytes; when one has landed there is room again', async () => {
    const { promise: isLanded, resolve: land } = Promise.withResolvers<Response>()
    const page = open({}, { answer: () => isLanded })
    /* 20 KB each in UTF-8. */
    const report = () => page.sender!.event({ tags: { one: 'ж'.repeat(5000), more: 'ж'.repeat(5000) } })
    for (let count = 0; count < 4; count += 1) report()
    land(new Response('{}'))
    await settle()
    report()

    expect(page.fetchMock.mock.calls.map(([, { keepalive }]) => keepalive)).toEqual([true, true, false, false, true])
  })

  test('without a network: again when it is back', async () => {
    const page = open({}, { answer: refused })
    page.navigator.onLine = false
    page.chunk(UNSUPPORTED)
    await settle()
    const before = page.events().length
    page.online()
    await settle()

    expect([before, page.events().length]).toEqual([1, 2])
  })

  test('the store asks for a pause: nothing leaves, not even a report of a page that did not load', async () => {
    const pauses = ['60', '']
    const answer = () => Promise.resolve(new Response('{}', { headers: { 'retry-after': pauses.shift() ?? '' } }))
    const page = open({}, { answer })
    /* The answer to the second one, without a word of a pause, does not take it back. */
    for (const missing of ['importmap', 'module'] as const)
      page.chunk({ ...UNSUPPORTED, missing } as typeof UNSUPPORTED)
    await settle()
    page.timeout(LOAD_TIMEOUT)

    expect(page.events()).toHaveLength(2)
  })
})

describe('текст скрипта', () => {
  const hostile = { ...OPTIONS, release: '</script><!--\u2028\u2029"\'\\$&`', disabledRoutes: ['^/a/[^/]+$'] }

  test('разбирается как ES5 при любых значениях из настроек', () => {
    for (const options of [OPTIONS, { ...OPTIONS, release: undefined }, hostile]) {
      expect(() => parse(buildEarlyBeaconScript(options), { ecmaVersion: 5, sourceType: 'script' })).not.toThrow()
    }
  })

  test('значение из настроек не закрывает тег и доезжает без искажений', () => {
    expect(buildEarlyBeaconScript(hostile)).not.toMatch(/<\/script|<!--/iu)
    const page = open(hostile)
    page.chunk(UNSUPPORTED)
    expect(page.events()[0]?.release).toBe(hostile.release)
  })
})
