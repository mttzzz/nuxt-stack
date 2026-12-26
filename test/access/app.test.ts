import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { type Browser, chromium, type Page } from 'playwright-core'

import { accessTable, guestAccess } from '../../src/test/access/index.ts'
import { engines } from '../errors/helpers/browsers.ts'
import type { TestDatabase } from '../jobs/database.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { type FakeSentry, type SentryEvent, startFakeSentry } from '../sentry/helpers/fake-sentry.ts'
import { titlesOf } from '../sentry/helpers/sdk.ts'
import { flushSdk, sdkReady } from '../sentry/helpers/tab.ts'
import { type DatabaseProxy, openAccessDatabase, startDatabaseProxy } from './helpers/database.ts'
import { afterHtml, isReadBeforeCode } from './helpers/early-read.ts'

/* A consumer's production build: real Better Auth, Postgres behind a proxy that can be cut off, Chromium and a Sentry receiver. */

setDefaultTimeout(60_000)

/* Browser Sentry stays silent on localhost, so the page is opened under another name. */
const HOST = 'app.example.test'

interface App {
  /** Address for requests from the test. */
  url: string
  /** Address for the browser. */
  origin: string
  database: DatabaseProxy
  stop: () => Promise<void>
}

let sentry: FakeSentry
let database: TestDatabase
let browser: Browser
let dir: string
let app: App
let cleanups: (() => Promise<unknown>)[] = []

async function start(from: string, host = HOST): Promise<App> {
  const proxy = await startDatabaseProxy(database.url)
  const server = spawnServer(from, {
    POSTGRES_URL: proxy.url,
    BETTER_AUTH_SECRET: 'fixture-secret-fixture-secret-fixture',
    /* Without the address Better Auth in production sets the cookie with `Secure`, but the page is opened over http. */
    BETTER_AUTH_URL: `http://${host}`,
  })
  const url = await listeningUrl(server)
  return {
    url,
    origin: `http://${host}:${new URL(url).port}`,
    database: proxy,
    async stop() {
      server.kill()
      await Promise.all([server.exited, proxy.stop()])
    },
  }
}

/** A server of its own: a database failure and its once-a-minute report must not affect neighboring tests. */
async function startOwn({ from = dir } = {}): Promise<App> {
  const own = await start(from)
  cleanups.push(own.stop)
  return own
}

async function buildApp(env: Record<string, string> = {}): Promise<string> {
  const path = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['better-auth', 'drizzle-orm', 'postgres'],
  })
  await buildFixture(path, { FIXTURE_DSN: sentry.dsn, ...env })
  return path
}

beforeAll(async () => {
  sentry = startFakeSentry()
  database = await openAccessDatabase()
  dir = await buildApp()
  ;[app, browser] = await Promise.all([
    start(dir),
    chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] }),
  ])
}, 180_000)

afterAll(async () => {
  await Promise.all([browser?.close(), app?.stop()])
  await Promise.all([sentry?.stop(), database?.client.end(), dir && removeFixture(dir)])
})

beforeEach(() => {
  sentry.takeEvents()
})
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

interface Person {
  id: string
  name: string
  email: string
  cookie: string
}
let people = 0

/** A new person with their own live session. */
async function signUp({ permissions = [] as string[], partnerId = null as string | null } = {}): Promise<Person> {
  people += 1
  const email = `user${people}@example.com`
  const name = `Человек ${people}`
  const response = await fetch(`${app.url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { origin: app.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email, name, password: 'password' }),
  })
  const { user }: { user: { id: string } } = await response.json()
  await database.client`
    insert into profiles ("userId", "banned", "permissions", "partnerId")
    values (${user.id}, false, ${permissions}, ${partnerId})`
  const [cookie = ''] = response.headers.getSetCookie()
  return { id: user.id, name, email, cookie: cookie.split(';')[0]! }
}

const send = (path: string, { cookie = '', ...init }: RequestInit & { cookie?: string } = {}, to = app) =>
  fetch(to.url + path, { ...init, headers: { cookie, ...(init.body && { 'content-type': 'application/json' }) } })

/** Events the server has sent by this moment. */
async function serverEvents(of = app): Promise<SentryEvent[]> {
  await fetch(`${of.url}/api/flush`, { method: 'POST' })
  return sentry.takeEvents()
}

/** A browser event as the SDK sends it. */
const report = (message: string, cookie = '') => ({
  cookie,
  method: 'POST',
  body: `{"dsn":"named"}\n{"type":"event"}\n{"message":"${message}"}\n`,
})

const envelope = (statusCode: number, code: string) => ({ statusCode, message: expect.any(String), data: { code } })

describe('сервер', () => {
  test.each<[string, number, string, number, (person: Person) => Promise<unknown>]>([
    [
      'права нет',
      403,
      'FORBIDDEN',
      1,
      ({ id }) => database.client`
      update profiles set permissions = '{}' where "userId" = ${id}`,
    ],
    [
      'заблокирован',
      403,
      'ACCOUNT_BANNED',
      1,
      ({ id }) => database.client`
      update profiles set banned = true where "userId" = ${id}`,
    ],
    [
      'пользователь удалён, а сессия жива',
      401,
      'UNAUTHORIZED',
      0,
      ({ id }) => database.client`
      delete from profiles where "userId" = ${id}`,
    ],
    [
      'сессия истекла',
      401,
      'UNAUTHORIZED',
      0,
      ({ id }) => database.client`
      update session set "expiresAt" = now() - interval '1 day' where "userId" = ${id}`,
    ],
  ])('%s: %d %s в конверте Nitro, cookie сессии: %d; событий Sentry нет', async (_name, status, code, count, spoil) => {
    const person = await signUp({ permissions: ['viewReports'] })
    const granted = await send('/api/reports', person)
    expect(await granted.json()).toEqual({ viewer: person.name })
    expect(granted.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^better-auth\.session_token=.+Max-Age=604800/u),
    ])

    await spoil(person)
    const refused = await send('/api/reports', person)
    expect(refused.status).toBe(status)
    expect(await refused.json()).toMatchObject(envelope(status, code))
    const cookies = refused.headers.getSetCookie().filter((line) => line.startsWith('better-auth.session_token='))
    expect(cookies).toHaveLength(count)
    expect(await serverEvents()).toEqual([])
  })

  test('гость, за которого пользователя в контекст положил старый плагин, — всё равно гость', async () => {
    const response = await fetch(`${app.url}/api/reports`, { headers: { 'x-legacy-user': 'admin' } })
    expect(response.status).toBe(401)
  })

  test('работа после ответа: waitUntil есть и у ручки с телом', async () => {
    const person = await signUp({ permissions: ['viewReports'] })
    const title = crypto.randomUUID()
    const journal = async (): Promise<string[]> => (await send('/api/journal')).json()

    /* The work is still waiting for permission, but the response has already arrived: the work does not hold it up. */
    const response = await send('/api/reports', { ...person, method: 'POST', body: JSON.stringify({ title }) })
    expect(await response.json()).toEqual({ title })
    expect(await journal()).not.toContain(title)
    await send('/api/journal', { method: 'POST' })
    await until(async () => (await journal()).includes(title))
  })

  test('своя обёртка на событии nuxt/server, в том числе с телом', async () => {
    const person = await signUp({ permissions: ['viewReports'] })
    const post = { method: 'POST', body: '{"a":1}' }

    expect(await (await send('/api/portable', person)).json()).toEqual({ viewer: person.name, body: null })
    expect(await (await send('/api/portable', { ...person, ...post })).json()).toMatchObject({ body: { a: 1 } })
    expect((await send('/api/portable', post)).status).toBe(401)
  })

  test('способность упала — 500 и событие с пользователем, которого нашла обёртка', async () => {
    const person = await signUp()
    expect((await send('/api/broken', person)).status).toBe(500)

    const events = await serverEvents()
    expect(titlesOf(events)).toEqual(['RangeError: способность упала'])
    expect(events[0]?.user).toMatchObject({ id: person.id, email: person.email, username: person.name })
  })

  test('база пропала: 503 с Retry-After и одно предупреждение на все запросы; вернулась — работает без перезапуска', async () => {
    const own = await startOwn()
    const person = await signUp({ permissions: ['viewReports'] })
    await own.database.cut()
    const refused = await Promise.all([1, 2, 3].map(() => send('/api/reports', person, own)))

    for (const response of refused) {
      expect(response.status).toBe(503)
      expect(response.headers.get('retry-after')).toBe('5')
    }
    expect(await refused[0]?.json()).toMatchObject(envelope(503, 'SESSION_UNAVAILABLE'))
    /* A public endpoint needs no session, and neither does a guest without a cookie. */
    expect((await send('/api/journal', person, own)).status).toBe(200)
    expect((await send('/api/reports', {}, own)).status).toBe(401)
    expect((await send('/api/auth/get-session', person, own)).status).toBe(500)
    expect(await serverEvents(own)).toMatchObject([
      { level: 'warning', message: expect.stringContaining('сессию не прочитать') },
    ])

    await own.database.restore()
    await until(async () => (await send('/api/reports', person, own)).ok)
  })

  test('упало чтение пользователя в customSession — и ручка Better Auth отвечает 503, а не пустым 500', async () => {
    const own = await startOwn()
    const person = await signUp({ permissions: ['viewReports'] })
    await database.client`alter table profiles rename to profiles_gone`
    cleanups.push(async () => database.client`alter table if exists profiles_gone rename to profiles`)

    const session = await send('/api/auth/get-session', person, own)
    expect(session.status).toBe(503)
    expect(session.headers.get('retry-after')).toBe('5')
    expect(await session.json()).toMatchObject({ code: 'SESSION_UNAVAILABLE' })
    expect((await send('/api/reports', person, own)).status).toBe(503)
    expect(await serverEvents(own)).toMatchObject([{ level: 'warning' }])
  })

  test('туннель Sentry сам узнаёт, чьё событие; без базы событие уходит без имени', async () => {
    const own = await startOwn()
    const person = await signUp()
    await send('/api/sentry-tunnel', report('от вошедшего', person.cookie), own)
    await send('/api/sentry-tunnel', report('от гостя'), own)
    await own.database.cut()
    await send('/api/sentry-tunnel', report('без базы', person.cookie), own)

    const events = sentry.takeEvents()
    const senderOf = (message: string) => events.find((event) => event.message === message)?.user
    expect(senderOf('от вошедшего')).toMatchObject({ id: person.id, email: person.email, username: person.name })
    expect([senderOf('от гостя'), senderOf('без базы')]).toEqual([
      { ip_address: expect.any(String) },
      { ip_address: expect.any(String) },
    ])
  })

  test('guestAccess обходит маршруты этой сборки', async () => {
    const open = {
      '* /api/journal': [200, 'проба теста'],
      'POST /api/flush': [200, 'проба теста'],
      'POST /api/sentry-tunnel': [400, 'туннель открыт всем, тело пустое'],
      '* /api/auth/**': [404, 'Better Auth: такого пути у него нет'],
      '* /api/**': [404, 'ловушка: такой ручки нет'],
      'GET /api/partners/**': [404, 'ловушка рядом с `[id].get.ts`'],
    } as const
    const { '* /api/journal': _journal, ...forgotten } = open
    const cwd = process.cwd()
    process.chdir(dir)
    try {
      await guestAccess({ host: app.url, open })
      await expect(guestAccess({ host: app.url, open: forgotten })).rejects.toThrow(
        'GET /api/journal: гость получил 200',
      )
    } finally {
      process.chdir(cwd)
    }
  })

  test('accessTable обходит эту сборку: сессии Better Auth, права из базы, ручка под ловушкой', async () => {
    /* Better Auth allows a write only from its own address. */
    const own = await start(dir, 'localhost')
    cleanups.push(own.stop)
    const [partner, newcomer] = [
      await signUp({ permissions: ['viewReports'], partnerId: 'partner-own' }),
      await signUp(),
      await signUp({ partnerId: 'partner-foreign' }),
    ]
    const cwd = process.cwd()
    process.chdir(dir)
    try {
      const table = await accessTable({
        host: own.origin,
        database: database.url,
        people: { partner, newcomer },
        records: { partner: { own: 'partner-own', foreign: 'partner-foreign' } },
        bodies: { 'POST /api/auth/update-user': { name: 'Новое имя' } },
      })
      expect(table.split('\n')).toEqual(
        expect.arrayContaining([
          'GET /api/partners/:id — own: partner; foreign: nobody',
          expect.stringMatching(/^GET \/api\/broken — open: .+\?500; no valid request: 500 ".+"$/u),
          'GET /api/reports — open: partner',
          'POST /api/auth/update-user — open: partner, newcomer',
        ]),
      )
    } finally {
      process.chdir(cwd)
    }
    expect(await database.client`select name from "user" where id = ${partner.id}`).toEqual([
      { name: partner.name },
    ] as never)
  })
})

interface Tab {
  page: Page
  /** Paths the tab has visited, in order; consecutive repeats count once. */
  visited: string[]
  /** What `watchSession` reported over the whole life of the tab. */
  journal: () => Promise<string[]>
  /** Everything the tab sent to Sentry. A marker report goes last: once it has arrived, so has the rest. */
  events: () => Promise<SentryEvent[]>
}

async function openTab(
  person?: Person,
  { path = '/', at = app, engine = browser, unloadEvents = true, marks = [] as string[] } = {},
): Promise<Tab> {
  const context = await engine.newContext()
  cleanups.push(() => context.close())
  /* Flags by which the fixture changes behavior: set before the page's first script. */
  await context.addInitScript((names) => {
    for (const name of names) localStorage.setItem(name, '1')
  }, marks)
  /* Safari on iOS does not send `beforeunload`: the app uses it to learn that the tab is leaving. */
  if (!unloadEvents) {
    await context.addInitScript(() => {
      const listen = window.addEventListener.bind(window)
      window.addEventListener = (...args: Parameters<typeof listen>) => {
        if (args[0] !== 'beforeunload') listen(...args)
      }
    })
  }
  if (person !== undefined) {
    const separator = person.cookie.indexOf('=')
    const [name, value] = [person.cookie.slice(0, separator), person.cookie.slice(separator + 1)]
    await context.addCookies([{ name, value, url: at.origin }])
  }
  const page = await context.newPage()
  const visited: string[] = []
  page.on('framenavigated', (frame) => {
    const { pathname } = new URL(frame.url())
    if (frame === page.mainFrame() && pathname !== visited.at(-1)) visited.push(pathname)
  })
  await page.goto(at.origin + path)
  await page.waitForFunction('globalThis.isMounted === true')
  return {
    page,
    visited,
    journal: () => page.evaluate(() => JSON.parse(sessionStorage.journal ?? '[]')),
    async events() {
      /* The SDK arrives after the first screen and picks up everything the tab noticed before it. */
      await sdkReady(page)
      await flushSdk(page)
      await page.evaluate(() => {
        navigator.sendBeacon('/api/sentry-tunnel', '{"dsn":"named"}\n{"type":"event"}\n{"message":"end"}\n')
      })
      return sentry.eventsBefore('end')
    },
  }
}

const transitionsOf = (page: Page): Promise<number> => page.evaluate('transitions')
const heading = (page: Page, text: string) => page.getByRole('heading', { name: text, exact: true })
const loading = (page: Page) => page.getByRole('status', { name: 'Загрузка' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })

async function until(isDone: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 15_000
  while (!(await isDone())) {
    if (Date.now() > deadline) throw new Error('не дождались за 15 секунд')
    await Bun.sleep(50)
  }
}

/* The tab's clock advances in jumps: the test does not wait real minutes, while responses between jumps arrive over the network. */
async function passSeconds(page: Page, seconds: number): Promise<void> {
  for (let passed = 0; passed < seconds; passed += 5) {
    await page.clock.runFor(5_000)
  }
}

/** The build file that contains `text`. */
async function chunkWith(text: string): Promise<string> {
  const files = [...new Bun.Glob('*.js').scanSync(join(dir, '.output/public/_nuxt'))]
  const texts = await Promise.all(files.map((file) => Bun.file(join(dir, '.output/public/_nuxt', file)).text()))
  return files[texts.findIndex((content) => content.includes(text))]!
}

describe('вход и выход', () => {
  test('гостя ведёт на вход — и со страницы, которой нужно право; после входа — одним переходом туда, куда шёл', async () => {
    const person = await signUp({ permissions: ['viewReports'] })
    /* The gate comes after the sign-in check: otherwise a guest would see «нет доступа». */
    const { page, visited } = await openTab(undefined, { path: '/reports?year=2026#total' })
    await heading(page, 'Вход').waitFor()
    const before = await transitionsOf(page)
    await page.getByRole('textbox').fill(person.email)
    await button(page, 'войти').click()
    await heading(page, 'Отчёты').waitFor()
    await page.evaluate('refetch()')

    expect(visited).toEqual(['/reports', '/auth/signin', '/reports'])
    expect(page.url()).toBe(`${app.origin}/reports?year=2026#total`)
    expect(await transitionsOf(page)).toBe(before + 1)
  })

  test('вошёл в соседней вкладке: форма сама открывает нужную страницу, а обновили её — открывает middleware', async () => {
    const person = await signUp({ permissions: ['viewReports'] })
    const { page } = await openTab(undefined, { path: '/reports' })
    await heading(page, 'Вход').waitFor()
    const signIn = page.url()
    const neighbour = await page.context().newPage()
    await neighbour.goto(app.origin)
    await neighbour.getByRole('textbox').fill(person.email)
    await button(neighbour, 'войти').click()
    await neighbour.getByText(`Вошёл: ${person.name}`).waitFor()

    /* The person returning to the tab: a headless browser does not send this event itself. */
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await heading(page, 'Отчёты').waitFor()
    expect(new URL(page.url()).pathname).toBe('/reports')

    await page.goto(signIn)
    await heading(page, 'Отчёты').waitFor()
    expect(new URL(page.url()).pathname).toBe('/reports')
  })

  test('адрес возврата — ручка API: вошедший получает её ответ, а не 404 роутера', async () => {
    const { page } = await openTab(await signUp())
    await page.goto(`${app.origin}/auth/signin?redirect=/api/journal`)
    /* The URL in the address bar proves nothing: the router would show its own 404 under it. */
    await page.waitForFunction(() => document.contentType === 'application/json')
    expect(new URL(page.url()).pathname).toBe('/api/journal')
  })

  test.each([
    ['чужой адрес', String.raw`/\evil.example`],
    ['сама страница входа', '/Auth/Signin/?redirect=/auth/signin'],
  ])('в адресе возврата %s — вошедший попадает на главную', async (_name, target) => {
    const person = await signUp()
    const { page } = await openTab(person, { path: `/auth/signin?redirect=${encodeURIComponent(target)}` })
    await page.getByText(`Вошёл: ${person.name}`).waitFor()
    expect(page.url()).toBe(`${app.origin}/`)
  })

  test('шаг подключения по OAuth: вошедшего со страницы входа не уводит', async () => {
    const { page, visited } = await openTab(await signUp(), { path: '/auth/signin?client_id=c1&sig=s1' })
    await heading(page, 'Вход').waitFor()
    await page.evaluate('refetch()')
    expect(visited).toEqual(['/auth/signin'])
  })

  test('страница, открытая всем, сессии не ждёт', async () => {
    const { page } = await openTab()
    await page.route('**/api/auth/get-session', () => {})
    await page.goto(`${app.origin}/about`)
    await heading(page, 'О нас').waitFor()
  })

  test('выход со страницы: вход открывается и не возвращает назад, хотя стор ещё помнит пользователя', async () => {
    const { page, visited, journal } = await openTab(await signUp())
    await button(page, 'выйти').click()
    await heading(page, 'Вход').waitFor()
    await page.evaluate('refetch()')

    expect(visited).toEqual(['/', '/auth/signin'])
    /* `ended` also arrives on one's own sign-out; the project's flag told that case apart. */
    expect(await journal()).toEqual(['вышел сам'])
  })

  test('выход в соседней вкладке: эта узнаёт о нём сама, без запросов к API', async () => {
    const { page, journal } = await openTab(await signUp())
    const neighbour = await page.context().newPage()
    await neighbour.goto(app.origin)
    await button(neighbour, 'выйти').click()

    await heading(page, 'Вход').waitFor()
    expect(await journal()).toEqual(['ended'])
  })

  test('гость на открытой странице зовёт защищённую ручку — вкладка остаётся как есть', async () => {
    const { page, visited, journal } = await openTab(undefined, { path: '/auth/signin' })
    await page.evaluate(`detached('/api/reports')`)
    await page.waitForFunction('globalThis.failures === 1')

    expect(visited).toEqual(['/auth/signin'])
    expect(await journal()).toEqual([])
  })

  test('сессию удалили на сервере: сколько бы запросов ни отказало, ended один, и вкладка остаётся на входе', async () => {
    const person = await signUp({ permissions: ['viewReports'] })
    const { page, visited, journal, events } = await openTab(person)
    await page.getByText(`Вошёл: ${person.name}`).waitFor()
    await database.client`delete from session where "userId" = ${person.id}`

    await page.evaluate(`for (const path of ['/api/reports', '/api/partners/p1', '/api/reports']) detached(path)`)
    await heading(page, 'Вход').waitFor()
    await page.waitForFunction('globalThis.failures === 3')

    expect(await journal()).toEqual(['ended'])
    expect(visited).toEqual(['/', '/auth/signin'])
    expect(await events()).toEqual([])
  })
})

/** The code the server is expecting now: the fixture has nowhere to write it. */
async function codeOf(email: string): Promise<string> {
  const [row] = await database.client<{ value: string }[]>`
    select value from verification where identifier = ${`sign-in-otp-${email}`}`
  return row!.value.split(':')[0]!
}

/** The address step: request a code and get it from the database. */
async function requestCode(page: Page, email: string): Promise<string> {
  await page.getByRole('textbox', { name: 'адрес' }).fill(email)
  await button(page, 'получить код').click()
  await page.getByRole('textbox', { name: 'код' }).waitFor()
  return codeOf(email)
}

const codeField = (page: Page) => page.getByRole('textbox', { name: 'код' })
const refusalLine = (page: Page, text: string) => page.getByRole('alert').filter({ hasText: text })

async function enterCode(page: Page, code: string): Promise<void> {
  await codeField(page).fill(code)
  await button(page, 'войти').click()
}

const wrongFor = (code: string): string => (code === '111111' ? '222222' : '111111')

/** What the tab did with the export: how many times it was requested and how many files were downloaded. */
function watchFile(page: Page) {
  const seen = { requests: 0, downloads: 0 }
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/file') seen.requests += 1
  })
  page.on('download', () => {
    seen.downloads += 1
  })
  return seen
}

/* In a browser, the only way to check that something did not happen is to wait: a test cannot stop the
   browser's clock and network. */
const settle = (): Promise<void> => Bun.sleep(500)

/* The file is downloaded and the tab has left for the home page; a second request, if there were one,
   would also have gone out by the end of the wait. */
async function leftWithFile(page: Page, seen: { downloads: number }): Promise<void> {
  await until(async () => seen.downloads > 0)
  await page.getByRole('heading', { name: 'Главная' }).waitFor()
  await settle()
}

describe('вход по коду', () => {
  test('неверный код и обрыв сети: форма жива, код цел, а вход открывает страницу, на которую человек шёл', async () => {
    const person = await signUp({ permissions: ['viewReports'] })
    const { page } = await openTab(undefined, { path: '/auth/signin?otp&redirect=/reports' })
    await page.getByRole('textbox', { name: 'адрес' }).fill(person.email.toUpperCase())
    expect(await page.getByRole('textbox', { name: 'адрес' }).inputValue()).toBe(person.email)
    const code = await requestCode(page, person.email)

    await enterCode(page, wrongFor(code))
    await refusalLine(page, 'Неверный код').waitFor()
    expect(await codeField(page).inputValue()).toBe('')
    expect(await codeField(page).getAttribute('aria-invalid')).toBe('true')
    await codeField(page).fill('1')
    expect(await codeField(page).getAttribute('aria-invalid')).toBe('false')
    expect(await refusalLine(page, 'Неверный код').count()).toBe(0)

    await page.route('**/api/auth/sign-in/email-otp', (route) => route.abort('internetdisconnected'))
    await enterCode(page, code)
    await refusalLine(page, 'Нет связи, попробуйте ещё раз').waitFor()
    expect(await codeField(page).inputValue()).toBe(code)
    expect(await codeField(page).getAttribute('aria-invalid')).toBe('false')
    expect(await button(page, 'другой адрес').isEnabled()).toBe(true)

    await page.unroute('**/api/auth/sign-in/email-otp')
    await button(page, 'войти').click()
    await heading(page, 'Отчёты').waitFor()
    expect(new URL(page.url()).pathname).toBe('/reports')
  })

  test('шаг подключения по OAuth: после кода форма остаётся занятой, и никто не уводит', async () => {
    const person = await signUp()
    const { page, visited } = await openTab(undefined, { path: '/auth/signin?otp&client_id=c1&sig=s1' })
    const code = await requestCode(page, person.email)

    const answered = page.waitForResponse('**/api/auth/sign-in/email-otp')
    await enterCode(page, code)
    expect((await answered).ok()).toBe(true)
    await page.evaluate('refetch()')
    await settle()

    expect(visited).toEqual(['/auth/signin'])
    expect(await button(page, 'войти').isDisabled()).toBe(true)
  })
})

/* A file response does not change the tab, and WebKit aborts everything that is loading while a browser
   navigation has no response: the order matters, and it is checked in both engines. */
describe.each(engines.map(({ name, launch }) => [name, launch] as const))('возврат на файл, %s', (_name, launch) => {
  let engine: Browser
  let own: App
  beforeAll(async () => {
    ;[engine, own] = await Promise.all([launch(), start(dir, 'localhost')])
  })
  afterAll(async () => {
    await Promise.all([engine?.close(), own?.stop()])
  })

  describe.each([
    ['с beforeunload', true],
    ['без beforeunload, как Safari на iOS', false],
  ])('%s', (_title, unloadEvents) => {
    async function open(person?: Person, path = '/', marks: string[] = []): Promise<Tab> {
      const tab = await openTab(person, { path, at: own, engine, unloadEvents, marks })
      /* A network is not instant: from localhost the chunk manages to arrive before the browser navigation starts,
         and the order would not be checked. */
      await tab.page.route('**/_nuxt/*.js', async (route) => {
        await Bun.sleep(200)
        await route.continue()
      })
      return tab
    }
    const codeForm = (redirect: string, marks?: string[]) =>
      open(undefined, `/auth/signin?otp&redirect=${redirect}`, marks)
    /* Two shapes of the app: the navigation to the home page waits in middleware, with the same page component
       or one mounted anew. The home page also waits for its data: a file opened too early would abort that too. */
    const shapes = [
      ['переход ждёт в middleware', ['homeSlow', 'homeData']],
      ['а страницу входа тем временем монтируют заново', ['homeSlow', 'homeData', 'keyedPage']],
    ] as const

    test.each(shapes)('вошёл по коду, %s: файл скачан один раз, а главная открыта и работает', async (_how, marks) => {
      const person = await signUp({ permissions: ['viewReports'] })
      const { page } = await codeForm('/api/file', [...marks])
      const seen = watchFile(page)
      await enterCode(page, await requestCode(page, person.email))
      await leftWithFile(page, seen)

      expect(seen).toEqual({ requests: 1, downloads: 1 })
      expect(new URL(page.url()).pathname).toBe('/')
      await link(page, 'отчёты').click()
      await heading(page, 'Отчёты').waitFor()
    })

    test.each(shapes)('вошёл в соседней вкладке, %s: тоже один раз и на главную', async (_how, marks) => {
      const person = await signUp()
      const { page } = await codeForm('/api/file', [...marks])
      const seen = watchFile(page)
      await requestCode(page, person.email)
      const neighbour = await page.context().newPage()
      await neighbour.goto(own.origin)
      await neighbour.getByRole('textbox').fill(person.email)
      await button(neighbour, 'войти').click()
      await neighbour.getByText(`Вошёл: ${person.name}`).waitFor()

      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await leftWithFile(page, seen)
      expect(seen).toEqual({ requests: 1, downloads: 1 })
      expect(new URL(page.url()).pathname).toBe('/')
    })

    test('вошедший открыл страницу входа: один файл, главная, и обновление его не качает', async () => {
      const { page } = await open(await signUp())
      const seen = watchFile(page)
      /* The file response arrives while the page is loading: the page may then never get its `load` event. */
      await page.goto(`${own.origin}/auth/signin?redirect=/api/file`, { waitUntil: 'commit' })
      await leftWithFile(page, seen)
      expect(seen).toEqual({ requests: 1, downloads: 1 })
      expect(new URL(page.url()).pathname).toBe('/')

      await page.reload()
      await page.getByRole('heading', { name: 'Главная' }).waitFor()
      await settle()
      expect(seen).toEqual({ requests: 1, downloads: 1 })
    })

    test.each([
      ['из своего onMounted', 'homeRedirect'],
      ['из своего setup', 'homeSetup'],
      ['гардом роутера проекта', 'homeGuard'],
    ])('главная уводит дальше %s: файл один раз, а открыта страница, куда увели', async (_how, mark) => {
      const { page } = await open(await signUp({ permissions: ['viewReports'] }), '/about')
      await page.evaluate((name) => {
        localStorage.setItem(name, '1')
        localStorage.setItem('homeData', '1')
      }, mark)
      const seen = watchFile(page)
      await page.goto(`${own.origin}/auth/signin?redirect=/api/file`, { waitUntil: 'commit' })
      await until(async () => seen.downloads > 0)
      await heading(page, 'Отчёты').waitFor()
      await settle()
      expect(seen).toEqual({ requests: 1, downloads: 1 })
    })

    test('страницу входа монтируют заново, пока грузится чанк главной: файл ждёт её и открыт один раз', async () => {
      const chunk = await chunkWith('отчётов не видно')
      const person = await signUp()
      const { page } = await codeForm('/api/file')
      const seen = watchFile(page)
      const code = await requestCode(page, person.email)
      const answer = Promise.withResolvers<void>()
      await page.route(`**/_nuxt/${chunk}`, async (route) => {
        await answer.promise
        await route.continue()
      })
      const asked = page.waitForRequest(`**/_nuxt/${chunk}`)
      await enterCode(page, code)
      await asked
      /* The new form sees a signed-in user and leaves on its own: the second navigation supersedes the first. */
      await page.evaluate('remount()')
      await settle()
      expect(seen).toEqual({ requests: 0, downloads: 0 })

      answer.resolve()
      await leftWithFile(page, seen)
      expect(seen).toEqual({ requests: 1, downloads: 1 })
    })

    test('страницу входа монтируют заново раньше, чем начался переход: файл ждёт главную', async () => {
      const person = await signUp()
      const { page } = await codeForm('/api/file', ['slowLeave'])
      const seen = watchFile(page)
      await enterCode(page, await requestCode(page, person.email))
      await page.waitForFunction('globalThis.isLeaving === true')
      await page.evaluate('remount()')
      await leftWithFile(page, seen)
      expect(seen).toEqual({ requests: 1, downloads: 1 })
    })

    test('ручка с обычным ответом: её ответ на экране', async () => {
      const person = await signUp()
      const { page } = await codeForm('/api/journal')
      await enterCode(page, await requestCode(page, person.email))
      await page.waitForFunction(() => document.contentType === 'application/json')
      expect(new URL(page.url()).pathname).toBe('/api/journal')
    })
  })
})

/** Signed in by code with a return to a file, and the home page has whatever the mark turns on. */
async function leaveBroken(mark: string): Promise<{ page: Page; seen: { requests: number; downloads: number } }> {
  const person = await signUp()
  const { page } = await openTab(undefined, { path: '/auth/signin?otp&redirect=/api/file' })
  const seen = watchFile(page)
  const code = await requestCode(page, person.email)
  await page.evaluate((name) => localStorage.setItem(name, '1'), mark)
  await enterCode(page, code)
  return { page, seen }
}

async function goTo(page: Page, path: '/' | '/about'): Promise<void> {
  await page.evaluate(`go('${path}')`)
  await heading(page, path === '/' ? 'Главная' : 'О нас').waitFor()
  await settle()
}

/* The navigation to the home page did not happen: the file does not wait for the next one. It must not drop
   out of nowhere, either on another page or on the home page the person visits later. */
describe('возврат на файл, а на главную не попали', () => {
  test.each([
    ['middleware отменил переход', 'homeClosed'],
    ['гард роутера проекта бросил', 'homeThrow'],
  ])('%s', async (_name, mark) => {
    const { page, seen } = await leaveBroken(mark)
    /* The navigation of the sign-in itself has met it: later the mark would stop the one of the test. */
    await page.waitForFunction((name) => localStorage.getItem(name) === null, mark)
    await settle()
    await goTo(page, '/')
    expect(seen).toEqual({ requests: 0, downloads: 0 })
  })

  test('главная упала с фатальной ошибкой', async () => {
    /* The error is shown, and the person leaves it. */
    const { page, seen } = await leaveBroken('homeCrash')
    await page.getByText('Ошибка 500: главная упала').waitFor()
    await goTo(page, '/')
    expect(seen).toEqual({ requests: 0, downloads: 0 })
  })

  test('человек ушёл, пока переход ждал в middleware', async () => {
    const { page, seen } = await leaveBroken('homeSlow')
    await page.waitForFunction('globalThis.isHomeWaiting === true')
    await goTo(page, '/about')
    /* The interrupted navigation gets through its middleware later. */
    await settle()
    expect(seen).toEqual({ requests: 0, downloads: 0 })
  })

  test('человек ушёл, пока грузился чанк главной', async () => {
    const chunk = await chunkWith('отчётов не видно')
    const person = await signUp()
    const { page } = await openTab(undefined, { path: '/auth/signin?otp&redirect=/api/file' })
    const seen = watchFile(page)
    const code = await requestCode(page, person.email)
    const answer = Promise.withResolvers<void>()
    await page.route(`**/_nuxt/${chunk}`, async (route) => {
      await answer.promise
      await route.continue()
    })
    const asked = page.waitForRequest(`**/_nuxt/${chunk}`)
    await enterCode(page, code)
    await asked
    await goTo(page, '/about')
    answer.resolve()
    await settle()
    expect(seen).toEqual({ requests: 0, downloads: 0 })
  })
})

describe('запрос «кто вошёл» вместе с HTML', () => {
  /* The public-page flag is in the page's `definePageMeta` or comes from `publicPages`: it gets into
     the script at build time. */
  test.each([
    ['закрытая страница', '/', true],
    ['адрес, которого нет', '/nowhere', true],
    ['вход', '/auth/signin?redirect=/reports', true],
    ['открытая страница', '/about', false],
    ['открытая страница модуля', '/docs/api/orders', false],
  ])('%s (%s): раньше кода приложения — %p, а всего запрос один', async (_name, path, isEarly) => {
    const context = await browser.newContext()
    cleanups.push(() => context.close())
    const page = await context.newPage()
    let reads = 0
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/auth/get-session') reads += 1
    })
    const code = Promise.withResolvers<void>()
    await page.route('**/_nuxt/*.js', async (route) => {
      await code.promise
      await route.continue()
    })
    await page.goto(app.origin + path, { waitUntil: 'commit' })
    await afterHtml(page)
    code.resolve()
    await page.waitForFunction('globalThis.isMounted === true')

    /* A public page does not wait for the answer, but it asks too: the project's plugin creates the session store. */
    expect(await isReadBeforeCode(page, '/_nuxt/')).toBe(isEarly)
    expect(reads).toBe(1)
  })

  test('вошедшему — тоже один, и cookie из его ответа продлена', async () => {
    const person = await signUp()
    const { page } = await openTab(person)
    await page.getByText(`Вошёл: ${person.name}`).waitFor()

    const answered = await page.evaluate(() => performance.getEntriesByType('resource').map(({ name }) => name))
    expect(answered.filter((url) => url.endsWith('/api/auth/get-session'))).toHaveLength(1)
    /* The test had set the cookie without an expiry. */
    const [cookie] = await page.context().cookies()
    expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000)
  })
})

describe('открытые страницы', () => {
  test('гостя с адреса, которого нет, ведёт на вход: открыто только то, что так названо', async () => {
    const { page, visited } = await openTab(undefined, { path: '/nowhere?x=1' })
    await heading(page, 'Вход').waitFor()
    expect(visited).toEqual(['/nowhere', '/auth/signin'])
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/nowhere?x=1')
  })

  test('страница модуля из `publicPages` открыта гостю и сессии не ждёт', async () => {
    const { page } = await openTab()
    await page.route('**/api/auth/get-session', () => {})
    for (const path of ['/docs', '/docs/api/orders']) {
      await page.goto(app.origin + path)
      await heading(page, 'Документация').waitFor()
    }
  })

  test("`access: 'public'` вместе с `ability` — ошибка, а не открытая страница", async () => {
    const { page, events } = await openTab(await signUp({ permissions: ['viewReports'] }), { path: '/broken-public' })
    await page.getByText("Ошибка 500: [nuxt-stack] у страницы /broken-public и access: 'public', и ability").waitFor()
    expect(await heading(page, 'Открылась').count()).toBe(0)
    expect(titlesOf(await events()).join()).toContain('у страницы /broken-public')
  })
})

describe('гейт страниц', () => {
  test.each([
    ['по ссылке', true],
    ['по адресу', false],
  ])('право есть — страница открывается, нет — ошибка 403 с текстом способности: %s', async (_name, byLink) => {
    const open = async (person: Person, name: string, path: string): Promise<Tab> => {
      const tab = await openTab(person, byLink ? {} : { path })
      if (byLink) await link(tab.page, name).click()
      return tab
    }
    const allowed = await signUp({ permissions: ['viewReports'], partnerId: 'p1' })
    await heading((await open(allowed, 'отчёты', '/reports')).page, 'Отчёты').waitFor()
    await heading((await open(allowed, 'свой партнёр', '/partners/p1')).page, 'Партнёр p1').waitFor()

    const partner = await open(allowed, 'чужой партнёр', '/partners/p2')
    await heading(partner.page, 'Ошибка 403: Это не ваш партнёр').waitFor()
    const reports = await open(await signUp(), 'отчёты', '/reports')
    await heading(reports.page, 'Ошибка 403: У вас нет доступа к этому ресурсу').waitFor()
    expect(new URL(reports.page.url()).pathname).toBe('/reports')
    /* The denial is intentional: Sentry has no need to know about it. */
    expect([...(await partner.events()), ...(await reports.events())]).toEqual([])
  })

  test.each([
    ['по ссылке', '/', true],
    ['по адресу', '/typo', false],
  ])(
    'неизвестная способность — ошибка на экране и в Sentry, а не открытая страница: %s',
    async (_name, path, byLink) => {
      const { page, events } = await openTab(await signUp({ permissions: ['viewReports'] }), { path })
      if (byLink) await link(page, 'опечатка').click()
      await page.getByText('Ошибка 500: [nuxt-stack] способности «viewReportz» в списке проекта нет').waitFor()

      expect(await heading(page, 'Открылась').count()).toBe(0)
      expect(titlesOf(await events()).join()).toContain('способности «viewReportz»')
    },
  )

  test('права не подключены — страница с требованием не открывается', async () => {
    const { page, events } = await openTab(await signUp({ permissions: ['viewReports'] }), {
      path: '/reports?without-access',
    })
    await page.getByText('Ошибка 500: [nuxt-stack] права не подключены').waitFor()
    expect(titlesOf(await events()).join()).toContain('права не подключены')
  })
})

describe('вторая сборка фикстуры: deniedRedirect и страница, которую рендерит и сервер', () => {
  let from: string
  beforeAll(async () => {
    from = await buildApp({ FIXTURE_DENIED_REDIRECT: '/start', FIXTURE_SSR: '1' })
  }, 180_000)
  afterAll(() => from && removeFixture(from))

  test('отказ уводит на свою страницу; закрыта и та — ошибка 403, а не круг', async () => {
    const own = await startOwn({ from })
    /* `/start` itself redirects to `/reports`: the loop would close through a redirect that the project makes.
       On `/old-partner` the project redirects first. */
    const person = await signUp({ permissions: ['viewReports'] })
    for (const path of ['/partners/p1', '/old-partner']) {
      const { page } = await openTab(person, { path, at: own })
      await heading(page, 'Отчёты').waitFor()
    }

    const denied = await openTab(await signUp(), { path: '/partners/p1', at: own })
    await heading(denied.page, 'Ошибка 403: У вас нет доступа к этому ресурсу').waitFor()
    expect(await denied.events()).toEqual([])
  })

  test('сервер сессии не знает и страницу отдаёт, а право проверяет браузер', async () => {
    const own = await startOwn({ from })
    const response = await fetch(`${own.url}/reports`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<h1>Отчёты</h1>')

    const allowed = await openTab(await signUp({ permissions: ['viewReports'] }), { path: '/reports', at: own })
    expect(await heading(allowed.page, 'Отчёты').isVisible()).toBe(true)
    const denied = await openTab(await signUp(), { path: '/reports', at: own })
    await heading(denied.page, 'Ошибка 403: У вас нет доступа к этому ресурсу').waitFor()
  })
})

test('<Can>, <Cannot> и can в шаблоне меняются вместе с правами, без перезагрузки', async () => {
  const person = await signUp({ permissions: ['editReports'] })
  const { page } = await openTab(person)
  await page.getByText('отчётов не видно').waitFor()
  await page.getByText('правка видна').waitFor()

  await database.client`update profiles set permissions = '{viewReports}' where "userId" = ${person.id}`
  await page.evaluate('refetch()')
  await page.getByText('отчёты видны').waitFor()
  expect(await page.getByText(/отчётов не видно|правка видна/u).count()).toBe(0)
})

describe('база пропала посреди работы', () => {
  test('вкладка остаётся на месте, знает почему и продолжает сама, когда база вернулась', async () => {
    const own = await startOwn()
    const person = await signUp({ permissions: ['viewReports'] })
    const { page, visited, journal } = await openTab(person, { at: own })
    await button(page, 'загрузить').click()
    await page.getByText(`отчёты для ${person.name}`).waitFor()

    await own.database.cut()
    await button(page, 'загрузить').click()
    await page.getByText('отказ 503').waitFor()
    /* The permissions are known: navigation within the app does not need the database. */
    await link(page, 'отчёты').click()
    await heading(page, 'Отчёты').waitFor()
    await page.goBack()

    await own.database.restore()
    await until(async () => {
      await button(page, 'загрузить').click()
      await page.getByText(/^отчёты для|^отказ/u).waitFor()
      return page.getByText(`отчёты для ${person.name}`).isVisible()
    })
    expect(visited).toEqual(['/', '/reports', '/'])
    expect(await journal()).toEqual([])
  })

  test('перезагрузка без базы: страница ждёт, на вход не уводит и открывается сама', async () => {
    const own = await startOwn()
    const person = await signUp()
    const { page, visited } = await openTab(person, { at: own })
    await page.getByText(`Вошёл: ${person.name}`).waitFor()

    await own.database.cut()
    const refused = page.waitForResponse('**/api/auth/get-session')
    await page.reload()
    expect((await refused).status()).toBe(500)
    expect(await page.getByText('Вошёл:').count()).toBe(0)
    await own.database.restore()
    await page.getByText(`Вошёл: ${person.name}`).waitFor()

    expect(visited).toEqual(['/'])
  })

  test('перезагрузка без базы затянулась: на экране загрузка, а в Sentry не уходит, что приложение не поднялось', async () => {
    const own = await startOwn()
    const person = await signUp()
    const { page, visited, events } = await openTab(person, { at: own })
    await page.getByText(`Вошёл: ${person.name}`).waitFor()

    await own.database.cut()
    await page.clock.install()
    await page.reload()
    await passSeconds(page, 60)
    expect(await loading(page).isVisible()).toBe(true)

    await own.database.restore()
    await until(async () => (await send('/api/auth/get-session', person, own)).ok)
    await page.clock.runFor(5_000)
    await page.getByText(`Вошёл: ${person.name}`).waitFor()
    expect(await loading(page).count()).toBe(0)
    expect(visited).toEqual(['/'])
    expect(titlesOf(await events())).toEqual([])
  })

  test('сессия прочитана, а страница зависла — об этом отчёт есть', async () => {
    const { page, events } = await openTab(await signUp({ permissions: ['viewReports'] }))
    const chunk = await chunkWith('Отчёты')
    const answer = Promise.withResolvers<void>()
    await page.route(`**/_nuxt/${chunk}`, async (route) => {
      await answer.promise
      await route.continue()
    })
    await page.clock.install()
    const session = page.waitForResponse('**/api/auth/get-session')
    /* The project redirects from the start page to a section, and the section's chunk loads only after the session answer. */
    await page.goto(`${app.origin}/start`)
    expect((await session).ok()).toBe(true)
    await passSeconds(page, 60)

    answer.resolve()
    await heading(page, 'Отчёты').waitFor()
    expect(titlesOf(await events())).toEqual([expect.stringContaining('Приложение не загрузилось за 45 с')])
  })

  test('базы нет дольше двух минут — экран 503, а не вход', async () => {
    const own = await startOwn()
    const person = await signUp()
    const { page, visited } = await openTab(person, { at: own })
    await page.getByText(`Вошёл: ${person.name}`).waitFor()

    await own.database.cut()
    /* The tab's clock advances in jumps: the test does not wait two real minutes, while the answers come over the network. */
    await page.clock.install()
    await page.reload()
    await until(async () => {
      await page.clock.runFor(10_000)
      return page.getByText('Ошибка 503: Сервис временно недоступен').isVisible()
    })
    expect(visited).toEqual(['/'])
  })
})

const refusal = (status: number, code: string) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({ statusCode: status, message: 'отказ', data: { code } }),
})

describe('Sentry во вкладке', () => {
  const refusals = [
    ['сессию не прочитать', refusal(503, 'SESSION_UNAVAILABLE'), []],
    ['сессии нет', refusal(401, 'UNAUTHORIZED'), []],
    ['нет права на ручку', refusal(403, 'FORBIDDEN'), [expect.stringContaining('403')]],
    ['503 шлюза', { status: 503, body: 'no healthy upstream' }, [expect.stringContaining('503')]],
  ] as const

  const actions: Record<string, (page: Page) => Promise<unknown>> = {
    'в обработчике Vue': (page) => button(page, 'загрузить без catch').click(),
    'в промисе, который никто не ждёт': (page) => page.evaluate(`detached('/api/scripted')`),
    'под createError, как у useFetch': (page) => page.evaluate(`rewrapped('/api/scripted')`),
  }
  const cases = Object.keys(actions).flatMap((place) => refusals.map((refused) => ({ place, refused })))

  test.each(cases)('отказ API, которого никто не поймал, $place: $refused.0', async ({ place, refused }) => {
    const [, response, titles] = refused
    const { page, events } = await openTab(await signUp())
    await page.route('**/api/scripted', (route) => route.fulfill(response))
    await actions[place]!(page)
    await page.waitForFunction('globalThis.failures > 0')
    expect(titlesOf(await events())).toEqual([...titles])
  })

  test('о чём код сообщил сам, через логгер, уходит всегда', async () => {
    const { page, events } = await openTab(await signUp())
    await page.route('**/api/scripted', (route) => route.fulfill(refusal(503, 'SESSION_UNAVAILABLE')))
    await page.evaluate(`logged('/api/scripted')`)
    await page.waitForFunction('globalThis.failures > 0')
    expect(titlesOf(await events())).toEqual([expect.stringContaining('503')])
  })

  test('адреса нет — страница 404, но не событие', async () => {
    const { page, events } = await openTab(await signUp())
    await link(page, 'никуда').click()
    await page.getByText('Ошибка 404').waitFor()
    expect(await events()).toEqual([])
  })
})
