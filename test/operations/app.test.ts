import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { $ } from 'bun'
import { ofetch } from 'ofetch'
import type { Browser, Page } from 'playwright-core'

import { useOperation } from '../../src/operations/client.ts'
import { operationsSchema } from '../../src/operations/migrate.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openTestDatabase } from '../jobs/database.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import type { operationKit as Kit } from './browser-kit.ts'
import { openCommitCut } from './commit-cut.ts'
import { type Front, startFront } from './front.ts'

/* A consumer's production build: two processes behind an HTTP/2-gateway, real Postgres and browsers. */

/* A page global: only code inside `page.evaluate` uses it. */
declare const operationKit: typeof Kit

setDefaultTimeout(60_000)

const database = await openTestDatabase(85)
const { client } = database
let dir: string
let a: RunningServer
let b: RunningServer
let front: Front
let doomed: RunningServer | undefined

const start = (name: string, env: Record<string, string> = {}) =>
  startServer(dir, { POSTGRES_URL: database.url, FIXTURE_NAME: name, ...env })

beforeAll(async () => {
  await client`set client_min_messages = warning`
  await client`drop schema if exists nuxt_stack_operations cascade`
  await operationsSchema().run(client, () => undefined)
  await client`drop table if exists orders`
  await client`create table orders (id serial primary key, name text not null, ran_by text not null, length int)`
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['drizzle-orm', 'postgres'] })
  await buildFixture(dir, {})
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
  await $`openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout ${key} -out ${cert}`.quiet()
  ;[a, b] = await Promise.all([start('A'), start('B')])
  front = await startFront([a.origin, b.origin], {
    key: await readFile(key, 'utf8'),
    cert: await readFile(cert, 'utf8'),
  })
}, 180_000)

afterAll(async () => {
  a?.kill('SIGKILL')
  b?.kill('SIGKILL')
  await front?.stop()
  await Promise.all([removeFixture(dir), client.end()])
})

beforeEach(async () => {
  await client`truncate nuxt_stack_operations.operations, orders restart identity`
  front.posts.length = 0
})
afterEach(() => {
  doomed?.kill('SIGKILL')
  doomed = undefined
})

const orderCount = async () => {
  const [row] = await client<Array<{ count: number }>>`select count(*)::int as count from orders`
  return row!.count
}

const post = (server: RunningServer, path: string, key: string, body: object) =>
  fetch(`${server.origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify(body),
  })

describe('два процесса', () => {
  test('повтор, пришедший на другой, ждёт первую попытку и получает её ответ', async () => {
    const body = { name: 'заказ', delayMs: 1_000 }
    const first = post(a, '/api/orders', 'two-pods', body)
    await a.printed('работа «заказ» начата')
    const second = post(b, '/api/orders', 'two-pods', body)
    const answers = await Promise.all([first, second].map(async (sent) => (await sent).json()))
    expect(answers).toEqual([
      { id: 1, name: 'заказ', ranBy: 'A', answeredBy: 'A' },
      { id: 1, name: 'заказ', ranBy: 'A', answeredBy: 'B' },
    ])
    expect(await orderCount()).toBe(1)
  })

  test('первый убит посреди `run` — повтор получает «неизвестно» не позже чем через 20 секунд, а не второй запуск', async () => {
    doomed = await start('C', { FIXTURE_HOLD_MS: '60000' })
    const body = { name: 'платёж' }
    void post(doomed, '/api/orders', 'killed', body).catch(() => undefined)
    await doomed.printed('работа «платёж» начата')
    doomed.kill('SIGKILL')
    await doomed.exited

    const killed = performance.now()
    const repeat = await post(b, '/api/orders', 'killed', body)
    expect(performance.now() - killed).toBeLessThan(20_000)
    expect(repeat.status).toBe(409)
    expect(await repeat.json()).toMatchObject({ data: { code: 'OPERATION_UNKNOWN' } })
    expect(await orderCount()).toBe(0)
  })

  test('первый убит посреди транзакции — она откатилась, и повтор выполняет сам', async () => {
    doomed = await start('C', { FIXTURE_HOLD_MS: '60000' })
    const body = { name: 'в транзакции' }
    void post(doomed, '/api/orders-tx', 'killed-tx', body).catch(() => undefined)
    await doomed.printed('работа «в транзакции» начата')
    doomed.kill('SIGKILL')

    const repeat = await post(b, '/api/orders-tx', 'killed-tx', body)
    expect(await repeat.json()).toMatchObject({ name: 'в транзакции', ranBy: 'B' })
    expect(await orderCount()).toBe(1)
  })
})

/** A form with `useOperation` and the default transport, the app's `$fetch`: a call is a click on its button. */
function order(server: RunningServer, path: string, body: Record<string, unknown>) {
  const { run } = useOperation()
  return () => run(server.origin + path, { body })
}

describe('`useOperation` и ofetch', () => {
  /* Nuxt puts its `$fetch` into `globalThis`; in the project it has no retries. */
  beforeAll(() => {
    Reflect.set(globalThis, '$fetch', ofetch.create({ retry: 0 }))
  })
  afterAll(() => {
    Reflect.deleteProperty(globalThis, '$fetch')
  })

  test('соединение с базой оборвано на COMMIT — тот же ключ получает записанное, второй записи нет', async () => {
    const cut = await openCommitCut(database.url)
    try {
      doomed = await start('C', { POSTGRES_URL: cut.url })
      const send = order(doomed, '/api/orders-tx', { name: 'на COMMIT' })
      cut.arm()
      await expect(send()).rejects.toMatchObject({ statusCode: 500 })
      expect(await orderCount()).toBe(1)
      expect(await send()).toMatchObject({ id: 1, name: 'на COMMIT', ranBy: 'C' })
      expect(await orderCount()).toBe(1)
    } finally {
      await cut.stop()
    }
  })

  test('три щелчка: `reply` упал после работы, затем 503 сессии, затем ответ — заказ один', async () => {
    const send = order(a, '/api/orders', { name: 'три щелчка', brokenReply: true, sessionDownOnRepeat: true })
    await expect(send()).rejects.toMatchObject({ statusCode: 500 })
    await expect(send()).rejects.toMatchObject({ statusCode: 503 })
    expect(await send()).toMatchObject({ id: 1, name: 'три щелчка', ranBy: 'A' })
    expect(await orderCount()).toBe(1)
  })

  test('после неизвестного исхода форму открыли заново и отправили то же — заказ один', async () => {
    const body = { name: 'открыли заново', brokenReply: true }
    await expect(order(a, '/api/orders', body)()).rejects.toMatchObject({ statusCode: 500 })
    expect(await order(a, '/api/orders', body)()).toMatchObject({ id: 1, name: 'открыли заново' })
    expect(await orderCount()).toBe(1)
  })

  test('отказ `run` отпускает ключ: следующий щелчок выполняет действие заново', async () => {
    const send = order(a, '/api/orders', { name: 'склад', refusedOnce: true })
    await expect(send()).rejects.toMatchObject({ statusCode: 409 })
    expect(await send()).toMatchObject({ id: 1, name: 'склад' })
  })
})

describe.each(engines.map(({ name, launch }) => [name, launch] as const))('%s, HTTP/2', (name, launch) => {
  let browser: Browser
  let page: Page

  beforeAll(async () => {
    browser = await launch()
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    page = await context.newPage()
  })
  afterAll(() => browser?.close())

  const shown = async () => {
    await page.waitForFunction(() => document.querySelector('output')?.textContent !== '')
    return page.textContent('output')
  }

  test('действия с файлами различаются по файлам, а повтор того же идёт с прежним ключом', async () => {
    await page.goto(front.origin)
    const bundle = await Bun.build({
      entrypoints: [join(import.meta.dir, 'browser-kit.ts')],
      target: 'browser',
      format: 'iife',
      /* As in the Nuxt client build. */
      define: { 'import.meta.server': 'false' },
    })
    await page.addScriptTag({ content: await bundle.outputs[0]!.text() })
    const results = await page.evaluate(() => operationKit.keysOfPairs())
    expect(Object.keys(results)).toHaveLength(6)
    for (const [pair, result] of Object.entries(results)) {
      expect({ pair, ...result }).toEqual({ pair, repeated: true, distinct: true })
    }
    const parts = await page.evaluate(() => operationKit.keysOfParts())
    expect(Object.keys(parts)).toHaveLength(3)
    for (const [part, result] of Object.entries(parts)) {
      expect({ part, ...result }).toEqual({ part, sent: 2, distinct: true, repeated: true })
    }
  })

  test('соединение оборвано до ответа — работа одна, страница видит ответ первой попытки', async () => {
    await page.goto(front.origin)
    front.dropNext()
    await page.click('button')
    let answer = await shown()
    if (name === 'webkit') {
      /* WebKit does not resend a POST by itself: the user sees the failure and clicks again, and
         `useOperation` sends the same key. */
      expect(answer).toBe('обрыв')
      await page.click('button')
      answer = await shown()
    }
    expect(JSON.parse(answer!)).toEqual({ id: 1, name: 'со страницы', ranBy: 'A', answeredBy: 'B' })
    expect(front.posts.map(({ key, to, version }) => [key, to, version])).toEqual([
      [front.posts[0]!.key, 0, '2.0'],
      [front.posts[0]!.key, 1, '2.0'],
    ])
    expect(front.posts[0]!.key).toMatch(/^[0-9a-f]{32}$/u)
    expect(await orderCount()).toBe(1)
  })

  test('загрузка 20 МБ, отвеченная раньше чтения тела: страница видит ответ, а не обрыв', async () => {
    await page.goto(front.origin)
    const upload = () =>
      page.evaluate(async () => {
        const form = new FormData()
        form.append('file', new File([new Uint8Array(20 * 1024 * 1024)], 'big.bin', { lastModified: 0 }))
        const response = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'idempotency-key': 'upload' },
          body: form,
        })
        return { status: response.status, body: (await response.json()) as unknown }
      })
    const file = { id: 1, name: 'big.bin:20971520', ranBy: 'A' }
    expect(await upload()).toEqual({ status: 200, body: { ...file, answeredBy: 'A' } })
    expect(await upload()).toEqual({ status: 200, body: { ...file, answeredBy: 'B' } })
    const repeat = front.posts[1]!
    expect(repeat.length).toBeGreaterThan(20 * 1024 * 1024)
    expect(repeat.receivedAtAnswer).toBeLessThan(repeat.length)
    expect(await orderCount()).toBe(1)
  })
})
