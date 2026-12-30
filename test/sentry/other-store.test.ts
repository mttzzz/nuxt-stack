import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { type Browser, chromium } from 'playwright-core'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from './helpers/app.ts'
import { type FakeSentry, type SentryEvent, startFakeSentry } from './helpers/fake-sentry.ts'
import { flushSdk, play, sdkReady } from './helpers/tab.ts'

/* One build, and the pod is told of another store at its start. Tabs know only the store of the build. */

setDefaultTimeout(60_000)

/* Browser Sentry stays silent on localhost, so the page is opened under another name. */
const HOST = 'app.example.test'
const HEADERS = { 'x-user': 'u1', 'x-forwarded-for': '203.0.113.50' }

let built: FakeSentry
let other: FakeSentry
let dir: string
let browser: Browser

beforeAll(async () => {
  built = startFakeSentry({ key: 'buildkey' })
  other = startFakeSentry({ key: 'podkey' })
  dir = await installFixture()
  await buildFixture(dir, { FIXTURE_DSN: built.dsn, SENTRY_RELEASE: 'release-1' })
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] })
})
afterAll(async () => {
  await Promise.all([browser?.close(), built?.stop(), other?.stop(), dir && removeFixture(dir)])
})
beforeEach(() => {
  for (const store of [built, other]) {
    store.behave('well')
    store.takeEvents()
    store.envelopes.length = 0
    store.keys.length = 0
  }
})

/** Runs the pod for the time of `use`; answers with its log. */
async function withPod(SENTRY_DSN: string | undefined, use: (url: string) => Promise<void>): Promise<string> {
  const log = Bun.file(join(dir, `stderr-${crypto.randomUUID()}.log`))
  await using cleanup = new AsyncDisposableStack()
  const pod = spawnServer(dir, { SENTRY_DSN }, log)
  cleanup.defer(async () => {
    pod.kill()
    await pod.exited
  })
  await use(await listeningUrl(pod))
  return await log.text()
}

const titleOf = ({ message, exception }: SentryEvent): string | undefined => message ?? exception?.values.at(-1)?.value

/** An error of the server and of the browser by each of its three ways. The titles of what a store got. */
async function breakEverything(url: string, store: FakeSentry): Promise<SentryEvent[]> {
  await fetch(`${url}/api/boom`, { headers: HEADERS })
  await fetch(`${url}/api/flush`, { method: 'POST' })

  const origin = `http://${HOST}:${new URL(url).port}`
  const context = await browser.newContext({ extraHTTPHeaders: HEADERS })
  const bySdk = await context.newPage()
  await bySdk.goto(origin)
  await sdkReady(bySdk)
  await play(bySdk, 'detached')
  await flushSdk(bySdk)

  /* The file of the SDK does not come: the sender of the page itself reports. */
  const plain = await context.newPage()
  await plain.addInitScript(() => Object.assign(window, { requestIdleCallback: () => 0 }))
  await plain.goto(origin)
  await plain.getByRole('button').waitFor()
  await plain.route('**/_nuxt/*.js', (route) => route.abort())
  await play(plain, 'rejected')

  /* The app does not start at all. */
  const early = await context.newPage()
  await early.route('**/_nuxt/*.js', (route) => route.abort())
  await early.goto(origin)
  await early.evaluate(() => {
    const detail = { reason: 'load-timeout', stage: 'boot', timeoutMs: 45_000 }
    dispatchEvent(new CustomEvent('app:load-timeout', { detail }))
  })

  const events: SentryEvent[] = []
  const isComplete = (): boolean =>
    ['boom', 'detached boom', 'rejected boom', 'Приложение не загрузилось'].every((title) =>
      events.some((event) => titleOf(event)?.startsWith(title)),
    )
  for (let attempt = 0; !isComplete() && attempt < 400; attempt += 1) {
    await Bun.sleep(25)
    events.push(...store.takeEvents())
  }
  expect(isComplete()).toBe(true)
  const senders = events.map((event) => `${event.sdk?.name}: ${titleOf(event)}`)
  /* The page without its scripts may also have told that they did not come. */
  expect(senders).toEqual(
    expect.arrayContaining([
      'sentry.javascript.bun: boom',
      'sentry.javascript.vue: detached boom',
      'nuxt-stack.early-beacon: rejected boom',
      'nuxt-stack.early-beacon: Приложение не загрузилось за 45 с: сбой при старте',
    ]),
  )
  await context.close()
  return events
}

test('у пода другой SENTRY_DSN: туда идёт всё, с его ключом, пользователем и IP; по адресу сборки — ничего', async () => {
  await withPod(other.dsn, async (url) => {
    for (const event of await breakEverything(url, other)) {
      expect(event).toMatchObject({ release: 'release-1', user: { id: 'u1', ip_address: '203.0.113.50' } })
    }
  })
  const wire = other.envelopes.join('\n')

  expect(new Set(other.keys)).toEqual(new Set(['podkey']))
  expect(wire).toContain('"type":"session"')
  expect(wire).toContain(`"dsn":"${other.dsn}"`)
  expect(wire).not.toContain('buildkey')
  expect(wire).not.toContain(new URL(built.url).host)
  expect(built.envelopes).toEqual([])
})

test('переменную убрали — снова адрес сборки', async () => {
  await withPod(undefined, async (url) => {
    await breakEverything(url, built)
  })

  expect(new Set(built.keys)).toEqual(new Set(['buildkey']))
  expect(other.envelopes).toEqual([])
})

test('в переменной не DSN — об этом одна строка в журнале, а ошибки идут по адресу сборки', async () => {
  const log = await withPod('https://errors.example.com/42', async (url) => {
    await fetch(`${url}/api/boom`)
    await fetch(`${url}/api/flush`, { method: 'POST' })
  })

  expect(built.takeEvents().map(titleOf)).toEqual(['boom'])
  expect(log.match(/SENTRY_DSN — не DSN/gu)).toHaveLength(1)
  expect(log).not.toContain('errors.example.com')
})

test.each([
  ['refuse', 403],
  ['silent', 502],
] as const)('хранилище не принимает (%s) — вкладке всё равно 200, и ждёт она недолго', async (mode, status) => {
  await withPod(other.dsn, async (url) => {
    other.behave(mode)
    const startedAt = performance.now()
    const response = await fetch(`${url}/api/sentry-tunnel`, {
      method: 'POST',
      body: `{"dsn":"${built.dsn}"}\n{"type":"client_report"}\n{"discarded_events":[]}`,
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status })
    expect(performance.now() - startedAt).toBeLessThan(8_000)
  })
  expect(built.envelopes).toEqual([])
})
