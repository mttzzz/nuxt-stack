import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { loadNuxt } from '@nuxt/kit'
import { parse } from 'acorn'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import { buildEarlySessionScript } from '../../src/access/early-session.ts'
import { type RoutedPage, sessionlessPages } from '../../src/access/public-pages.ts'
import { setupAccess } from '../../src/access/setup.ts'
import type { AccessOptions } from '../../src/access/types.ts'
import { minifyInline } from '../../src/inline-scripts/minify.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { afterHtml, isReadBeforeCode } from './helpers/early-read.ts'
import type { kit as Kit } from './helpers/session-kit.ts'
import { type Failure, type SessionServer, startSessionServer } from './helpers/session-server.ts'

/* The "who is signed in" request goes out together with the HTML, and the answer goes to the app's first
   read. The page is the package's script and a real Better Auth client, which knows nothing about the early
   request; the server stages the failures. The same in a project's production build is in app.test.ts. */

setDefaultTimeout(60_000)

/* A page global: only code inside `page.evaluate` uses it. */
declare const kit: typeof Kit

const PAGES: RoutedPage[] = [
  { path: '/' },
  { path: '/orders' },
  { path: '/about', meta: { access: 'public' } },
  { path: '/auth/signin', meta: { access: 'public' } },
]
const script = (baseURL = '/') => buildEarlySessionScript({ baseURL, skip: sessionlessPages(PAGES, baseURL) })
const signedIn = (name: string) => ({ session: { id: 's1', token: 't1' }, user: { id: 'u1', name, permissions: [] } })

let server: SessionServer
const contexts: BrowserContext[] = []

beforeAll(async () => {
  server = await startSessionServer()
})
afterAll(() => server.stop())
beforeEach(() => {
  server.reset()
  server.script = script()
  server.answer = () => signedIn('Анна')
})
afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
})

async function until(isDone: () => boolean, what: string, limitMs = 20_000): Promise<void> {
  const deadline = Date.now() + limitMs
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${what}`)
    await Bun.sleep(20)
  }
}

interface Tab {
  page: Page
  /** Errors that nobody caught. */
  errors: string[]
  /** What the app learned about the session once the answer arrived: the signed-in user's name and how many read failures it saw. */
  known: () => Promise<{ name?: string; failures: number }>
}

function watchPage(page: Page): Tab {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return {
    page,
    errors,
    async known() {
      await page.waitForFunction(() => 'kit' in window && kit.isAnswered())
      return page.evaluate(() => kit.seen())
    },
  }
}

async function openTab(browser: Browser, path: string, prepare?: (page: Page) => Promise<unknown>): Promise<Tab> {
  const context = await browser.newContext()
  contexts.push(context)
  const page = await context.newPage()
  const tab = watchPage(page)
  await prepare?.(page)
  await page.goto(server.origin + path, { waitUntil: 'commit' })
  return tab
}

const readsOf = (count: number, limitMs?: number) =>
  until(() => server.reads.length === count, `чтений сессии: ${String(count)}`, limitMs)
/* Chromium keeps an identical request queued for its cache while the previous one is unanswered, for up to 20 seconds. */
const AT_ONCE_MS = 5_000

/** The store starts the first read with a zero timer: the next such timer fires after it. */
const afterFirstRead = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve)
      }),
  )

describe.each(engines.map(({ name, launch }) => [name, launch] as const))('%s', (name, launch) => {
  let browser: Browser
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser?.close())
  const open = (path: string, prepare?: (page: Page) => Promise<unknown>) => openTab(browser, path, prepare)
  /** The page code arrives later than the request from its HTML went out. */
  async function openEarly(path: string): Promise<Tab> {
    const release = server.holdCode()
    const tab = await open(path)
    await readsOf(1)
    release()
    return tab
  }

  test('сессия прочитана, пока код страницы ещё грузится, и приложению достаётся этот же ответ', async () => {
    const { page, known, errors } = await openEarly('/orders')
    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toEqual(['/api/auth/get-session'])
    expect(await page.context().cookies()).toMatchObject([{ name: 'reads', value: '1' }])
    expect(errors).toEqual([])
  })

  test('приложение спросило, пока ответ в пути: ждёт его же, второго запроса нет', async () => {
    const { promise, resolve } = Promise.withResolvers<object>()
    server.answer = () => promise
    const { page, known } = await open('/orders')
    await page.waitForFunction(() => 'kit' in window)
    await afterFirstRead(page)
    resolve(signedIn('Анна'))

    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toHaveLength(1)
  })

  test('ответ отдают один раз: следующее чтение — обычный запрос', async () => {
    const { page, known } = await open('/orders')
    await known()
    server.answer = () => signedIn('Борис')
    await page.evaluate(() => kit.refetch())

    expect(await known()).toEqual({ name: 'Борис', failures: 0 })
    expect(server.reads).toHaveLength(2)
  })

  test('гость: «сессии нет» — тоже ответ, второй раз не спрашивают', async () => {
    server.answer = () => null
    const { known } = await openEarly('/auth/signin')
    expect(await known()).toEqual({ failures: 0 })
    expect(server.reads).toHaveLength(1)
  })

  test.each<[string, Failure]>([
    ['обрыв до ответа', 'drop'],
    ['обрыв посреди тела', 'cut'],
    ['500', 500],
    ['503', 503],
    ['429', 429],
  ])('ранний запрос не удался, %s: приложение читает само и о сбое не знает', async (_name, failure) => {
    server.failures = [failure]
    const { known, errors } = await open('/orders')

    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toHaveLength(2)
    expect(errors).toEqual([])
  })

  test('сервис лежит: сбой видит чтение самого приложения, а дальше — прежнее ожидание с повтором через 5 секунд', async () => {
    server.failures = [503, 503]
    const { page, known } = await open('/orders', (opening) => opening.clock.install())
    expect(await known()).toEqual({ failures: 1 })
    expect(server.reads).toHaveLength(2)

    const waited = page.evaluate(() => kit.waitForSession())
    await page.clock.runFor(5_000)
    expect(await waited).toBe(true)
    expect(server.reads).toHaveLength(3)
  })

  test('сервер молчит: через 10 секунд после раннего запроса приложение спрашивает само', async () => {
    server.failures = ['silent']
    const { page, known } = await open('/orders', (opening) => opening.clock.install())
    await page.waitForFunction(() => 'kit' in window)
    await page.clock.runFor(10_000)

    await readsOf(2, AT_ONCE_MS)
    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
  })

  test('сервер молчит, а сессию перечитывают (вкладку показали): новое чтение раннего запроса не ждёт', async () => {
    server.failures = ['silent']
    const { page, known } = await open('/orders')
    await page.waitForFunction(() => 'kit' in window)
    await afterFirstRead(page)
    await page.evaluate(() => void kit.refetch())

    await readsOf(2, AT_ONCE_MS)
    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
  })

  /* The clock has moved forward but the timers have not: this is how a laptop wakes up and how a tab comes back via the Back button. */
  test.each([
    ['свежий ответ берут', 9_999, 1],
    ['ответу 10 секунд — спрашивают заново', 10_000, 2],
  ])('код страницы грузился долго: %s', async (_name, age, reads) => {
    const openedAt = Date.UTC(2030, 0, 1)
    const release = server.holdCode()
    const { page, known } = await open('/orders', (opening) => opening.clock.setFixedTime(openedAt))
    await readsOf(1)
    await page.clock.setFixedTime(openedAt + age)
    release()

    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toHaveLength(reads)
  })

  test.each([
    ['с токеном', { auth: { type: 'Bearer', token: 'secret' } }, 'authorization'],
    ['со своим заголовком', { headers: { 'x-tenant': 'b' } }, 'x-tenant'],
  ])('клиент проекта спрашивает %s: ответ без него — на другой вопрос', async (_name, fetchOptions, header) => {
    server.answer = ({ headers }) => (headers[header] === undefined ? null : signedIn('Анна'))
    const { known } = await open(`/orders?client=${encodeURIComponent(JSON.stringify({ fetchOptions }))}`)

    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toHaveLength(2)
  })

  test.each([
    ['человек вошёл', 'sign-in', 2],
    ['сессию прочли с другими параметрами', 'query', 3],
  ])('раньше приложения %s — ранний ответ уже не годится', async (_name, first, reads) => {
    server.answer = () => signedIn(`чтение ${String(server.reads.length)}`)
    const { known } = await open(`/auth/signin?first=${first}`)

    expect(await known()).toEqual({ name: `чтение ${String(reads)}`, failures: 0 })
    expect(server.reads).toHaveLength(reads)
  })

  test('клиент создан после обёрток `fetch`: ответ проходит сквозь них', async () => {
    const { known } = await openEarly('/orders?late')
    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toHaveLength(1)
  })

  test('приложение не в корне сайта: свой адрес ручек и страниц', async () => {
    server.script = script('/portal/')
    const client = encodeURIComponent(JSON.stringify({ basePath: '/portal/api/auth' }))
    const { known } = await openEarly(`/portal/orders?client=${client}`)
    expect(await known()).toEqual({ name: 'Анна', failures: 0 })
    expect(server.reads).toEqual(['/portal/api/auth/get-session'])
  })

  test.each([
    ['/about', false],
    ['/About/', false],
    ['/auth/signin', true],
    ['/orders', true],
    ['/about/team', true],
    ['/nowhere', true],
  ])('страница %s: запрос уходит вместе с HTML — %p, а всего он один', async (path, isEarly) => {
    const release = server.holdCode()
    const { page, known } = await open(path)
    await afterHtml(page)
    release()

    await known()
    expect(await isReadBeforeCode(page, '/kit.js')).toBe(isEarly)
    expect(server.reads).toHaveLength(1)
  })

  test('вкладка прежней выкатки открыла ссылку в новой: у той свой запрос и свой ответ', async () => {
    const first = await open('/orders')
    await first.known()
    /* Rollout: the page code has a new name. */
    server.codeFile = 'kit.v2.js'
    server.answer = () => signedIn(`чтение ${String(server.reads.length)}`)
    const release = server.holdCode()
    const opened = first.page.waitForEvent('popup')
    await first.page.evaluate(() => {
      window.open('/orders')
    })
    const second = watchPage(await opened)
    await readsOf(2)
    release()

    expect(await second.known()).toEqual({ name: 'чтение 2', failures: 0 })
    expect(server.reads).toHaveLength(2)
    await first.page.evaluate(() => kit.refetch())
    expect(await first.known()).toEqual({ name: 'чтение 3', failures: 0 })
  })

  test.each(['fetch', 'Proxy'])('браузер без %s: скрипт молчит и ничего не ломает', async (missing) => {
    server.holdCode()
    const { page, errors } = await open('/orders', (opening) =>
      opening.addInitScript((global) => {
        Reflect.deleteProperty(window, global)
      }, missing),
    )
    await afterHtml(page)
    expect(errors).toEqual([])
    expect(server.reads).toEqual([])
  })

  /* WebKit writes no stack for such errors. */
  test.if(name === 'chromium')(
    'ответ отдан — и скрипта нет в стеках сетевых сбоев: по ним Sentry узнаёт issue',
    async () => {
      const { page, known } = await open('/orders')
      await known()
      const stack = await page.evaluate(() => fetch('http://127.0.0.1:1/').catch((error: Error) => error.stack))
      expect(stack).toContain('Failed to fetch')
      expect(stack).not.toContain('/orders')
    },
  )
})

test('страница вернулась из кеша «назад — вперёд»: сессию спрашивает заново, прежний ответ ей не достаётся', async () => {
  /* Only full Chromium has this cache, and Playwright turns it off. */
  const browser = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] })
  try {
    const { page, known } = await openTab(browser, '/orders')
    await known()
    await page.evaluate(() => {
      window.addEventListener('pageshow', ({ persisted }) => Object.assign(window, { persisted }))
    })
    await page.goto(`${server.origin}/about`)
    server.answer = () => signedIn('Борис')
    await page.goBack({ waitUntil: 'commit' })
    expect(await page.evaluate('persisted')).toBe(true)

    await page.evaluate(() => kit.refetch())
    expect(await known()).toEqual({ name: 'Борис', failures: 0 })
  } finally {
    await browser.close()
  }
})

describe('текст скрипта', () => {
  const text = buildEarlySessionScript({ baseURL: '/"</script><!--/', skip: '^/"</script><!--/$' })

  test('разбирается браузером, который знает только ES5, и не закрывает собственный тег', () => {
    expect(() => parse(text, { ecmaVersion: 5 })).not.toThrow()
    expect(text).not.toMatch(/<\/script|<!--/i)
  })

  /* It ships in the HTML of every page. */
  test('не больше двух килобайт до сжатия', () => {
    expect(script().length).toBeLessThan(2_000)
  })
})

describe('настройка проекта', () => {
  let dir: string
  beforeAll(async () => {
    dir = await installFixture()
  })
  afterAll(() => removeFixture(dir))

  /** What the module would put into the <head> of pages. */
  async function headOf(options: AccessOptions, { baseURL = '/', dev = false } = {}): Promise<string> {
    const nuxt = await loadNuxt({ cwd: dir, dev, ready: false, overrides: { app: { baseURL } } })
    try {
      nuxt.runWithContext(() => {
        setupAccess(options, nuxt)
      })
      await nuxt.callHook('pages:resolved', [{ path: '/docs' }])
      const contents = nuxt.options.nitro.virtual?.['#nuxt-stack/inline-scripts']
      if (typeof contents !== 'function') return ''
      const { head }: { head: string } = await import(`data:text/javascript,${encodeURIComponent(await contents())}`)
      return head
    } finally {
      await nuxt.close()
    }
  }

  test('скрипт знает адрес приложения и страницы из `publicPages`', async () => {
    const skip = sessionlessPages([{ path: '/docs', meta: { access: 'public' } }], '/portal/')
    const expected = await minifyInline(buildEarlySessionScript({ baseURL: '/portal/', skip }))
    expect(await headOf({ publicPages: ['/docs'] }, { baseURL: '/portal/' })).toContain(expected)
    expect(await headOf({ publicPages: ['/docs'] }, { baseURL: '/portal' })).toContain(expected)
  })

  test('`earlySession: false` — скрипта нет; нет его и в dev', async () => {
    expect(await headOf({ earlySession: false })).toBe('')
    expect(await headOf({}, { dev: true })).toBe('')
  })
})

describe('какие страницы открыты', () => {
  const routed: RoutedPage[] = [
    { path: '/' },
    { path: '/about', meta: { access: 'public' } },
    { path: '/docs/:pathMatch(.*)*', meta: { access: 'public' } },
    { path: '/invite/:code()', meta: { access: 'public' } },
    { path: '/news/:year?', meta: { access: 'public' } },
    { path: '/a.b', meta: { access: 'public' } },
    { path: '/help', meta: { access: 'public' }, children: [{ path: '' }, { path: 'api' }] },
    { path: '/team', children: [{ path: 'jobs', meta: { access: 'public' } }] },
    { path: '/auth/signin', meta: { access: 'public' } },
    /* Matches any address, although the router will show its own page for it. */
    { path: '/:slug(.*)*', meta: { access: 'public' } },
  ]

  test.each([
    ['/about', true],
    ['/ABOUT/', true],
    ['/about/team', false],
    ['/docs', true],
    ['/docs/', true],
    ['/docs/api/orders', true],
    ['/docsets', false],
    ['/invite/x1', true],
    ['/invite', false],
    ['/invite/x1/edit', false],
    ['/news', true],
    ['/news/2030', true],
    ['/a.b', true],
    ['/aXb', false],
    ['/help', true],
    ['/help/api', true],
    ['/team', false],
    ['/team/jobs', true],
    ['/auth/signin', false],
    ['/', false],
    ['/orders', false],
  ])('%s: %p', (path, expected) => {
    expect(new RegExp(sessionlessPages(routed, '/'), 'i').test(path)).toBe(expected)
    expect(new RegExp(sessionlessPages(routed, '/portal/'), 'i').test(`/portal${path}`)).toBe(expected)
  })

  test('открытых нет — не открыта ни одна; открыта главная — только она', () => {
    const none = new RegExp(sessionlessPages([{ path: '/' }], '/'), 'i')
    expect(['/', '/orders'].map((path) => none.test(path))).toEqual([false, false])
    const home = new RegExp(sessionlessPages([{ path: '/', meta: { access: 'public' } }], '/portal/'), 'i')
    expect(['/portal', '/portal/', '/portal/orders'].map((path) => home.test(path))).toEqual([true, true, false])
  })
})
