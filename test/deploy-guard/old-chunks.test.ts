import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { connect } from 'node:net'
import { brotliCompressSync } from 'node:zlib'

import { type Browser, chromium } from 'playwright-core'

import { createStorage, storageConfigFromEnv } from '../../src/storage/index.ts'
import {
  assets,
  assetWith,
  buildFixture,
  openApp,
  readAsset,
  startDev,
  startUpstream,
  until,
  type Upstream,
} from './helpers/app.ts'
import { type Bucket, startBucket } from './helpers/bucket.ts'
import { openTab, type Tab } from './helpers/tab.ts'

/* `oldChunksFrom` on a production build: files that are not in the image, the server gets from the bucket. */

setDefaultTimeout(60_000)

const ADDRESS = { FIXTURE_OLD_CHUNKS: 'https://my-app.example.com' }
const YEAR = 'public, max-age=31536000, immutable'

let bucket: Bucket
let server: Upstream

beforeAll(async () => {
  await buildFixture('old-chunks', ADDRESS)
  bucket = startBucket()
  server = await startUpstream(false, { NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM: bucket.url })
})

afterAll(async () => {
  await Promise.all([server?.stop(), bucket?.stop()])
})

afterEach(() => {
  bucket.objects.clear()
  bucket.requests.length = 0
})

const about = () => assetWith('about release-1')
const failure = () =>
  new Response('<Error><Code>SlowDown</Code><Message>Reduce your rate</Message></Error>', { status: 503 })
const clientFile = () => new Response('файл клиента')

function click(tab: Tab, name: string): Promise<void> {
  return tab.page.getByRole('button', { name, exact: true }).click()
}

function ask(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(server.url + path, init)
}

/** The response to a path sent as is: `fetch` would collapse `..` itself. */
function askRaw(path: string): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  const { hostname, port } = new URL(server.url)
  let answer = ''
  const socket = connect(Number(port), hostname, () => {
    socket.write(`GET ${path} HTTP/1.1\r\nhost: ${hostname}\r\nconnection: close\r\n\r\n`)
  })
  socket.on('data', (data) => {
    answer += data.toString()
  })
  socket.on('close', () => {
    resolve(answer)
  })
  socket.on('error', reject)
  return promise
}

describe('файл прошлой сборки', () => {
  test.each([
    ['чанк', '_nuxt/old.js', 'text/javascript', YEAR],
    ['стиль', '_nuxt/old.css', 'text/css', YEAR],
    ['шрифт', '_fonts/old.woff2', 'font/woff2', YEAR],
    ['манифест', '_nuxt/builds/meta/old.json', 'application/json', 'no-cache'],
  ])('%s отдаётся из бакета, но со своими заголовками', async (_name, key, type, cache) => {
    const foreign = { 'content-type': 'binary/octet-stream', 'cache-control': 'private', 'x-amz-meta-author': 'me' }
    bucket.objects.set(key, () => new Response('из бакета', { headers: foreign }))

    const [got, head] = await Promise.all([ask(`/${key}?v=1`), ask(`/${key}`, { method: 'HEAD' })])

    expect(await got.text()).toBe('из бакета')
    expect(await head.text()).toBe('')
    for (const { status, headers } of [got, head]) {
      expect(status).toBe(200)
      expect(headers.get('content-type')).toBe(type)
      expect(headers.get('cache-control')).toBe(cache)
      expect(headers.has('x-amz-meta-author')).toBe(false)
      expect(headers.get('x-app-build-id')).toMatch(/^[\w-]{36}$/)
    }
    expect(bucket.requests.map(({ method }) => method).toSorted()).toEqual(['GET', 'HEAD'])
    expect(bucket.requests.some(({ headers }) => headers.has('authorization'))).toBe(false)
  })

  test.each([403, 404])('в бакете его тоже нет (%i) → 404, который браузер не запомнит', async (status) => {
    bucket.objects.set('_nuxt/gone.js', () => new Response('<Error/>', { status }))

    const { status: answer, headers } = await ask('/_nuxt/gone.js')

    expect(answer).toBe(404)
    expect(headers.get('cache-control')).toBe('no-store')
  })

  test('большой файл идёт потоком: начало приходит раньше, чем бакет отдал конец', async () => {
    const rest = Promise.withResolvers<void>()
    bucket.objects.set(
      '_nuxt/big.js',
      () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode('начало '))
              await rest.promise
              controller.enqueue(new TextEncoder().encode('конец'))
              controller.close()
            },
          }),
        ),
    )

    const { body } = await ask('/_nuxt/big.js')
    const reader = body!.pipeThrough(new TextDecoderStream()).getReader()

    expect((await reader.read()).value).toBe('начало ')
    rest.resolve()
    expect((await reader.read()).value).toBe('конец')
  })
})

/* Chunks are in the bucket both compressed and, from earlier rollouts, as is. The storage is real: a fake
   does not know what the real storage answers about a compressed file. */
describe('настоящее хранилище', () => {
  const config = storageConfigFromEnv(JSON.parse(process.env.HOSTSTACK_SERVER_ENV_JSON ?? '{}'))
  const storage = createStorage(() => config, { acl: 'public-read' })
  const text = `export default ${JSON.stringify('чанк '.repeat(20_000))}`
  let live: Upstream

  beforeAll(async () => {
    live = await startUpstream(false, { NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM: storage.publicUrl('') })
  })
  afterAll(() => live?.stop())

  test.each([
    ['сжатым', brotliCompressSync(text), 'br'],
    ['как есть', new TextEncoder().encode(text), undefined],
  ])('чанк залит %s → вкладка получает его целым и читаемым', async (_name, body, contentEncoding) => {
    const key = `_nuxt/${crypto.randomUUID()}.js`
    await storage.put({ key, body, contentEncoding, contentType: 'text/javascript' })
    try {
      const [got, head] = await Promise.all([
        fetch(`${live.url}/${key}`),
        fetch(`${live.url}/${key}`, { method: 'HEAD' }),
      ])

      expect(await got.text()).toBe(text)
      for (const { status, headers } of [got, head]) {
        expect(status).toBe(200)
        expect(headers.get('content-type')).toBe('text/javascript')
        expect(headers.get('cache-control')).toBe(YEAR)
      }
    } finally {
      await storage.delete(key)
    }
  })
})

describe('сбой бакета', () => {
  /* What the server has written since this point. */
  let from = 0
  beforeEach(() => {
    from = server.log().length
  })

  test('моргнул → повтор, браузер ничего не заметил', async () => {
    const answers = [failure, () => new Response('со второй попытки')]
    bucket.objects.set('_nuxt/flaky.js', () => answers.shift()!())

    expect(await (await ask('/_nuxt/flaky.js')).text()).toBe('со второй попытки')
  })

  test('лежит или молчит → 502 без кеша за считаные секунды; одна строка в логе, а не ошибка на каждый чанк', async () => {
    bucket.objects.set('_nuxt/broken.js', failure)
    bucket.objects.set('_nuxt/silent.js', () => Promise.withResolvers<Response>().promise)
    const startedAt = performance.now()

    const answers = await Promise.all(['silent', 'broken', 'broken', 'broken'].map((name) => ask(`/_nuxt/${name}.js`)))

    expect(performance.now() - startedAt).toBeLessThan(10_000)
    expect(answers.map(({ status }) => status)).toEqual([502, 502, 502, 502])
    expect(new Set(answers.map(({ headers }) => headers.get('cache-control')))).toEqual(new Set(['no-store']))
    await until(() => server.log().includes('[deploy-guard]'), 'сервер промолчал о сбое')
    expect(server.log().match(/\[deploy-guard\] .*/g)).toEqual([
      '[deploy-guard] бакет не отдаёт чанки прошлых сборок — SlowDown: Reduce your rate',
    ])
    expect(server.log().slice(from)).not.toContain('[error-hook]')
  })

  test.each([
    ['как есть', new TextEncoder().encode('начало'), {}],
    ['сжатого', brotliCompressSync(crypto.randomUUID().repeat(100)).subarray(0, 30), { 'content-encoding': 'br' }],
  ])(
    'оборвался посреди файла, %s → обрывается и загрузка: обрубок чанка браузер запомнил бы на год',
    async (_name, start, headers) => {
      bucket.objects.set(
        '_nuxt/cut.js',
        () =>
          new Response(
            new ReadableStream({
              async start(controller) {
                controller.enqueue(start)
                await Bun.sleep(100)
                controller.error(new Error('обрыв'))
              },
            }),
            { headers },
          ),
      )

      await expect((async () => (await ask('/_nuxt/cut.js')).text())()).rejects.toThrow()
      expect(server.log().slice(from)).not.toContain('[error-hook]')
    },
  )
})

describe('остальной бакет', () => {
  test.each([
    '/_nuxt/../client/private.txt',
    '/_nuxt/%2e%2e/client/private.txt',
    '/_nuxt/..%2Fclient%2Fprivate.txt',
    '/_nuxt/a%2F..%2F..%2Fclient%2Fprivate.txt',
    '/_nuxt/%252e%252e%252Fclient%252Fprivate.txt',
    '/_nuxt/..%5Cclient%5Cprivate.txt',
    '/_fonts/..%2F..%2Fmy-bucket%2Fclient%2Fprivate.txt',
    '/_nuxt//client/private.txt',
    '/_nuxt/%E0%A4%A',
    '/_nuxt/.env',
    '/_nuxt/.git/config',
    '/_nuxt/old.js.map',
    '/client/private.txt',
  ])('%s — в бакет не ходим', async (path) => {
    for (const key of ['client/private.txt', '_nuxt/.env', '_nuxt/.git/config', '_nuxt/old.js.map']) {
      bucket.objects.set(key, clientFile)
    }

    expect(await askRaw(path)).not.toContain('файл клиента')
    expect(bucket.requests).toEqual([])
  })
})

describe('файл из образа', () => {
  let ownBuildId = ''
  beforeAll(async () => {
    ownBuildId = (await ask('/api/plain')).headers.get('x-app-build-id') ?? ''
  })

  test.each([
    ['чанк', () => `_nuxt/${assets()[0]}`, YEAR],
    ['шрифт', () => '_fonts/example.woff2', YEAR],
    ['манифест своей сборки', () => `_nuxt/builds/meta/${ownBuildId}.json`, YEAR],
    ['манифест, который опрашивает каждая вкладка', () => '_nuxt/builds/latest.json', 'public, max-age=1, immutable'],
  ])('%s — без бакета и с прежним сроком', async (_name, keyOf, cache) => {
    const { status, headers } = await ask(`/${keyOf()}`)

    expect(status).toBe(200)
    expect(headers.get('cache-control')).toBe(cache)
    expect(bucket.requests).toEqual([])
  })

  test.each([
    ['br', 'br'],
    ['gzip', 'gzip'],
    ['identity', null],
  ])('заранее сжатая копия: просят %s', async (accepted, encoding) => {
    const { headers } = await ask(`/_nuxt/${assetWith('chunk-reload:attempts')}`, {
      headers: { 'accept-encoding': accepted },
    })

    expect(headers.get('content-encoding')).toBe(encoding)
    expect(headers.get('vary')).toBe('Accept-Encoding')
  })
})

describe('вкладка, открытая до выкатки', () => {
  let browser: Browser

  beforeAll(async () => {
    browser = await chromium.launch()
  })

  afterAll(async () => {
    await browser?.close()
  })

  const cleanups: (() => unknown)[] = []

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
  })

  /** A tab on the previous build: the server is already new, and the previous build's chunks are in the bucket. */
  async function openBeforeDeploy(): Promise<Tab> {
    for (const name of assets()) bucket.objects.set(`_nuxt/v1-${name}`, () => new Response(readAsset(name)))
    const app = openApp(server)
    const tab = await openTab(browser, app)
    cleanups.push(() => tab.page.context().close(), app.stop)
    await tab.open('/')
    await tab.page.getByTestId('home').waitFor()
    app.deploy()
    return tab
  }

  test('чанк есть в бакете → страница прежней сборки открылась без перезагрузки', async () => {
    const tab = await openBeforeDeploy()

    await click(tab, '/about')
    await tab.page.getByText('about release-1').waitFor()

    expect(tab.documents).toEqual(['/'])
    expect(tab.reports).toEqual([])
  })

  test('сеть моргнула на предзагрузке → guard находит чанк в бакете и вкладку не трогает', async () => {
    const tab = await openBeforeDeploy()

    await tab.blip(about(), () => click(tab, 'show link'))
    await until(() => tab.reports.length > 0, 'guard не вынес вердикт')

    expect(tab.reports[0]).toMatchObject({ reason: 'not-stale', probes: ['200', '200', '200', '200'] })
    expect(tab.documents).toEqual(['/'])
  })

  test('чанка нет нигде → одна загрузка новой сборки, сразу на нужную страницу', async () => {
    const tab = await openBeforeDeploy()
    bucket.objects.delete(`_nuxt/v1-${about()}`)

    await click(tab, '/about')
    await tab.page.getByText('about release-2').waitFor()

    expect(tab.documents).toEqual(['/', '/about?sdg-retry=chunk'])
  })
})

describe('настройка', () => {
  test.each([
    ['не адрес', { FIXTURE_OLD_CHUNKS: 'my-app.example.com' }, '«my-app.example.com» — нужен полный адрес бакета'],
    ['не http', { FIXTURE_OLD_CHUNKS: 's3://my-app' }, '«s3://my-app» — нужен полный адрес бакета'],
  ])('%s → сборка останавливается и говорит почему', async (_name, env, says) => {
    await expect(buildFixture('invalid', env)).rejects.toThrow(says)
  })

  test('в nuxt dev выключено: прошлых сборок там нет', async () => {
    bucket.objects.set('_nuxt/old.js', () => new Response('из бакета'))
    bucket.objects.set('_fonts/old.woff2', () => new Response('из бакета'))
    const dev = await startDev({ ...ADDRESS, NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM: bucket.url })
    try {
      const answers = await Promise.all(['/_nuxt/old.js', '/_fonts/old.woff2'].map((path) => fetch(dev.url + path)))
      expect(await Promise.all(answers.map((answer) => answer.text()))).not.toContain('из бакета')
      expect(bucket.requests).toEqual([])
    } finally {
      await dev.stop()
    }
  })
})
