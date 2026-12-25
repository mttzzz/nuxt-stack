import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { type Browser, chromium } from 'playwright-core'

import { describeFailure } from '../../src/errors/index.ts'
import { buildFixture, installFixture, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { refused } from './helpers/fetch-errors.ts'

/* A consumer's production build: `$fetch` from Nuxt templates in the browser and during render, refusals from
   a real Nitro and their parsing in the browser. */

setDefaultTimeout(60_000)

/* The address from the ready line: a Nitro entry without the package's module has its own line. */
async function listeningUrl(started: ReturnType<typeof spawnServer>): Promise<string> {
  let output = ''
  for await (const chunk of started.stdout.pipeThrough(new TextDecoderStream())) {
    output += chunk
    const port = /Listening on:? \S+:(?<port>\d+)/u.exec(output)?.groups?.port
    if (port !== undefined) return `http://127.0.0.1:${port}`
  }
  throw new Error(`сервер вышел, не начав слушать:\n${output}`)
}

let dir: string
let server: ReturnType<typeof spawnServer>
let url: string
let browser: Browser
let report: Record<string, unknown>
let hits: Record<string, number>

const json = async (path: string, init?: RequestInit) => {
  const headers = { accept: 'application/json', 'content-type': 'application/json' }
  const response = await fetch(`${url}${path}`, { ...init, headers })
  const body: object = await response.json()
  return { status: response.status, headers: response.headers, body }
}

beforeAll(async () => {
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['zod'] })
  await buildFixture(dir, {})
  server = spawnServer(dir, {})
  url = await listeningUrl(server)
  browser = await chromium.launch()
  const page = await browser.newPage()
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('#report')?.textContent)
  report = JSON.parse((await page.textContent('#report'))!)
  await json('/api/own-fetch')
  hits = await (await fetch(`${url}/api/hits`)).json()
}, 180_000)

afterAll(async () => {
  server?.kill('SIGKILL')
  await Promise.all([browser?.close(), server?.exited, dir && removeFixture(dir)])
})

describe('$fetch сборки без повторов', () => {
  test.each(['client', 'client-own', 'client-raw', 'client-global', 'ssr', 'ssr-global', 'ssr-use-fetch'])(
    '%s — один запрос',
    (key) => {
      expect(hits[key]).toBe(1)
    },
  )

  test.each(['client-retry', 'ssr-retry'])('retry в вызове главнее (%s)', (key) => {
    expect(hits[key]).toBe(3)
  })

  test("import { $fetch } from 'ofetch' повторяет, как повторял", () => {
    expect(hits.ofetch).toBe(2)
  })
})

describe('отказы собранного сервера', () => {
  test('тело — статус, текст и data; поля причины в ответ не уезжают', async () => {
    const { status, headers, body } = await json('/api/refuse', { method: 'POST' })
    expect(status).toBe(502)
    expect(body).toMatchObject({
      status: 502,
      statusCode: 502,
      message: 'Сервис не ответил',
      data: { code: 'UPSTREAM', details: { id: 1 } },
    })
    expect(JSON.stringify(body)).not.toContain('внутреннее')
    expect(JSON.stringify(body)).not.toContain('Upstream says no')
    expect(headers.get('x-upstream')).toBeNull()
  })

  test('до хука error доходит HTTPError с той самой причиной', async () => {
    await json('/api/refuse', { method: 'POST' })
    expect((await json('/api/seen')).body).toEqual({ name: 'HTTPError', causeIsOriginal: true })
  })

  test('браузер читает код и текст createAppError', () => {
    expect(report.refuse).toEqual({
      kind: 'unavailable',
      status: 502,
      code: 'UPSTREAM',
      details: { id: 1 },
      text: 'Сервис не ответил',
      isOutcomeUnknown: false,
    })
  })

  test.each([
    'body-schema',
    'body-parse',
    'query-schema',
    'query-parse',
    'nitro-body-parse',
    'nitro-query-parse',
    'message-only',
  ])('отказ проверки zod (%s) — подсказка поля, а не JSON', async (way) => {
    const { status, body } = await json(`/api/invalid/${way}`, { method: 'POST', body: '{}' })
    expect(describeFailure(refused(status, body)).text).toBe('Укажите почту')
  })

  test('непойманный parseAsync — 500 без слов', async () => {
    const { status, body } = await json('/api/invalid/parse-async', { method: 'POST', body: '{}' })
    expect(status).toBe(500)
    expect(describeFailure(refused(status, body))).not.toHaveProperty('text')
  })

  test('необработанная ошибка: вид server и ни слова из неё', () => {
    expect(report.crash).toEqual({ kind: 'server', status: 500, isOutcomeUnknown: false })
  })
})

describe('шаблон $fetch устроен иначе', () => {
  test.each([
    ['changed', 'fetch.client.mjs'],
    ['missing', 'fetch.server.mjs'],
  ])(
    'сборка падает, а не молчит (%s)',
    async (mode, filename) => {
      await expect(buildFixture(dir, { FIXTURE_BREAK_FETCH: mode })).rejects.toThrow(
        `не нашли, где Nuxt создаёт $fetch (шаблон ${filename})`,
      )
    },
    180_000,
  )
})
