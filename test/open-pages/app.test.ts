import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type { Browser, Page } from 'playwright-core'
import { stringifyQuery } from 'vue-router'

import { checkLive } from '../../src/cli/live.ts'
import { criticalPathBudget } from '../../src/test/e2e/budget.ts'
import { documentPage, formPage } from '../../src/test/open-pages.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { removeFixture } from '../sentry/helpers/app.ts'
import {
  buildPortal,
  codeOf,
  difference,
  openTab,
  type Portal,
  SESSION,
  signUp,
  startPortal,
  visit,
} from './helpers.ts'

/* Production build of a portal behind sign-in: the card without scripts, sign-in as ready HTML,
   everything else as in the same build without `openPages`. */

setDefaultTimeout(120_000)
const BUILD_MS = 600_000

const SIGN_IN = '/auth/signin'
const STALE = { cookie: `theme=dark; ${SESSION}=stale.signature` }

let dirs: string[] = []
let open: Portal
let closed: Portal

beforeAll(async () => {
  dirs = [await buildPortal(false), await buildPortal(true)]
  ;[open, closed] = await Promise.all([startPortal(dirs[0]!), startPortal(dirs[1]!)])
  /* From here on guests get the ready form on the first try. */
  await formPage(open.url + SIGN_IN)
}, BUILD_MS)
afterAll(async () => {
  await Promise.all([open?.stop(), closed?.stop()])
  await Promise.all(dirs.map(removeFixture))
})

/* A server the test shares with no one: the first request it gets is the test's own. */
const started: Portal[] = []
async function fresh(env?: Record<string, string>): Promise<Portal> {
  const portal = await startPortal(dirs[0]!, env)
  started.push(portal)
  return portal
}
afterEach(async () => {
  await Promise.all(started.splice(0).map(({ stop }) => stop()))
})

const hasForm = ({ html }: { html: string }): boolean => /<input\b[^>]*name="email"/u.test(html)
/** URLs the server drew on its own rather than on a guest's request. */
const ownDraws = async ({ renders }: Portal): Promise<string[]> =>
  (await renders()).map(({ url }) => url).filter((url) => url.startsWith('http://localhost/'))

/* Rendering runs on its own: on a busy machine the guest leaves with the response before it has finished. */
async function until(isDone: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 30_000
  while (!(await isDone()) && Date.now() < deadline) await Bun.sleep(20)
}

/** As `signInRedirect` in the tab writes it: the router of the app. */
const signInFor = (target: string): string => `${SIGN_IN}?${stringifyQuery({ redirect: target })}`

describe('вход готовым HTML', () => {
  test('форма, заголовок, язык и запрет поиска — в HTML, экрана загрузки поверх неё нет', async () => {
    await formPage(open.url + SIGN_IN)
    const { status, headers, html } = await visit(open.url + SIGN_IN)
    expect(status).toBe(200)
    expect(headers['content-type']).toBe('text/html;charset=utf-8')
    expect(headers['cache-control']).toContain('no-store')
    expect(html).toContain('<html  lang="ru">')
    expect(html).toContain('<title>Вход · my-app</title>')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).not.toContain('<div data-sdg-loading')
    expect(html).toContain('data-nuxt-stack="access-early-session"')
  })

  test('до запуска кнопка выключена: иначе по Enter адрес человека ушёл бы в адресную строку', async () => {
    const { html } = await visit(open.url + SIGN_IN)
    expect(html.match(/<button\b[^>]*type="submit"[^>]*>/gu)).toEqual([expect.stringMatching(/\sdisabled\b/u)])
  })

  test('import map стоит раньше любого модуля: иначе повторный визит с готовым кешем не запустился бы', async () => {
    const { html } = await visit(open.url + SIGN_IN)
    const map = html.indexOf('type="importmap"')
    const modules = [...html.matchAll(/rel="modulepreload"|type="module"/gu)].map(({ index }) => index)
    expect(map).toBeGreaterThan(0)
    expect(modules.length).toBeGreaterThan(1)
    expect(Math.min(...modules)).toBeGreaterThan(map)
  })

  test('рисуется один раз на всех, и от первого гостя в ней ничего нет', async () => {
    const portal = await fresh()
    const guests = ['анна', 'борис', 'вера'].map((name, index) => ({
      cookie: `name=${encodeURIComponent(name)}; nuxt-color-mode=dark`,
      'user-agent': `phone-${index}`,
      'accept-language': 'be',
      'x-forwarded-host': `host-${index}.example.com`,
      authorization: `Bearer token-${index}`,
    }))
    await formPage(portal.url + SIGN_IN)
    const answers = await Promise.all(guests.map((headers) => visit(portal.url + SIGN_IN, { headers })))
    expect(new Set(answers.map(({ html }) => html)).size).toBe(1)
    expect(answers[0]!.html).not.toContain('localhost')
    expect(await ownDraws(portal)).toEqual([`http://localhost${SIGN_IN}`])
    const [own] = await portal.renders()
    expect(own?.headers).toEqual({})
  })

  test('адрес возврата отдаётся из готовой, а то, что страница показывает сама, рисуется заново и не остаётся', async () => {
    const portal = await fresh()
    await formPage(portal.url + SIGN_IN)
    const stored = await visit(portal.url + SIGN_IN)
    expect((await visit(`${portal.url}${SIGN_IN}?redirect=%2Forders`)).html).toBe(stored.html)
    /* Counters append these to any link: the page reads none of them. */
    const counted = `${portal.url}${SIGN_IN}?utm_source=mail&utm_medium=link&redirect=%2Forders&fbclid=a&gclid=b&yclid=c&msclkid=d`
    expect((await visit(counted)).html).toBe(stored.html)
    expect(await ownDraws(portal)).toHaveLength(1)

    const asked = await visit(`${portal.url}${SIGN_IN}?sig=abc&redirect=%2Forders`)
    expect(asked.html).toContain('Приложение просит доступ')
    expect(hasForm(asked)).toBe(true)
    expect(await ownDraws(portal)).toHaveLength(2)
    expect((await visit(portal.url + SIGN_IN)).html).toBe(stored.html)
  })

  test('файлы — с того CDN, с которым запущен сервер, а автоповтор после сбоя берёт их у самого сервера', async () => {
    const portal = await fresh({ NUXT_APP_CDN_URL: 'https://cdn.example.com' })
    await formPage(portal.url + SIGN_IN)
    const hosts = async (search: string) => {
      const { html } = await visit(portal.url + SIGN_IN + search)
      return new Set([...html.matchAll(/(?:src|href)="(?<host>[^"]*)\/_nuxt\//gu)].map(({ groups }) => groups?.host))
    }
    expect(await hosts('')).toEqual(new Set(['https://cdn.example.com']))
    expect(await hosts('?sdg-retry=entry')).toEqual(new Set(['']))
    /* A file of `public/` is not on the CDN. */
    expect((await visit(`${portal.url}/cards/7`)).html).toContain(' src="/logo.svg"')
  })

  test.each<[name: string, path: string, init?: RequestInit]>([
    [
      'у кого есть cookie сессии: вошедшего приложение уводит, и форма только мелькнула бы',
      SIGN_IN,
      { headers: STALE },
    ],
    ['адрес с косой чертой', `${SIGN_IN}/`],
    ['заглавные буквы', '/Auth/SignIn'],
    ['не чтение', SIGN_IN, { method: 'POST' }],
    ['a parameter the package knows nothing of', `${SIGN_IN}?ref=mail`],
    ['a refusal of Better Auth on the sign-in page itself', `${SIGN_IN}?error=access_denied`],
    ['a load that is tried again', `${SIGN_IN}?sdg-retry=entry`],
    ['a signed query tried again', `${SIGN_IN}?sig=abc&sdg-retry=entry`],
  ])('прежняя оболочка: %s', async (_name, path, init = {}) => {
    const [now, before] = await Promise.all([visit(open.url + path, init), visit(closed.url + path, init)])
    expect(hasForm(now)).toBe(false)
    expect(now.status).toBe(before.status)
    expect(difference(now, before)).toBeUndefined()
  })
})

describe('отрисовка входа сломана', () => {
  test.each([
    ['падает', 'throw', 'document is not defined'],
    ['рисует не форму', 'blank', 'в HTML нет поля ввода'],
  ])('%s — гость получает оболочку, а сервер не рисует её заново на каждого', async (_name, trouble, reason) => {
    const portal = await fresh({ NUXT_TROUBLE: trouble })
    const before = await visit(closed.url + SIGN_IN)
    /* How many times the server set about drawing the form and what it logged about it. */
    const effort = async () => ({ drawn: await ownDraws(portal), log: await portal.log() })
    const now = await visit(portal.url + SIGN_IN)
    expect(now.status).toBe(200)
    expect(difference(now, before)).toBeUndefined()
    await until(async () => (await portal.log()) !== '')
    const first = await effort()
    expect(first.drawn).toHaveLength(1)
    expect(first.log.trim().split('\n')).toEqual([expect.stringContaining(reason)])

    const next = await Promise.all([visit(portal.url + SIGN_IN), visit(`${portal.url}${SIGN_IN}?sig=1`)])
    expect(next.map(hasForm)).toEqual([false, false])
    expect(await effort()).toEqual(first)
  })

  test('не успевает — первый гость получает оболочку, следующие форму', async () => {
    const portal = await fresh({ NUXT_TROUBLE: 'slow' })
    const first = await visit(portal.url + SIGN_IN)
    expect(first.status).toBe(200)
    expect(hasForm(first)).toBe(false)
    await formPage(portal.url + SIGN_IN)
    /* For a separate page drawn for the sake of a parameter, the guest's wait is no longer than that. */
    expect(hasForm(await visit(`${portal.url}${SIGN_IN}?sig=1`))).toBe(false)
    expect(await portal.log()).toBe('')
  })
})

test('signed queries that come together are drawn a few at a time, the rest get the shell', async () => {
  const portal = await fresh({ NUXT_TROUBLE: 'busy' })
  await formPage(portal.url + SIGN_IN)
  const answers = await Promise.all(
    Array.from({ length: 30 }, (_, index) => visit(`${portal.url}${SIGN_IN}?sig=${index}`)),
  )
  expect(answers.map(({ status }) => status)).toEqual(Array.from({ length: 30 }, () => 200))
  const drawn = (await ownDraws(portal)).filter((url) => url.includes('?sig='))
  expect(drawn.length).toBeGreaterThan(0)
  expect(drawn.length).toBeLessThanOrEqual(12)
})

test('what app.vue subscribes to while being drawn stays for good; useSession() of Better Auth subscribes to nothing there', async () => {
  const portal = await fresh()
  await formPage(portal.url + SIGN_IN)
  for (let index = 0; index < 5; index += 1) await visit(`${portal.url}${SIGN_IN}?sig=${index}`)
  const listeners = async (): Promise<{ bus: number; session: number }> =>
    (await fetch(`${portal.url}/api/listeners`)).json()
  await until(async () => (await listeners()).bus >= 6)
  expect(await listeners()).toEqual({ bus: 6, session: 0 })
})

describe('гость на закрытой странице', () => {
  test.each([
    ['/', SIGN_IN],
    ['/orders', signInFor('/orders')],
    ['/orders?a=1&b=2', signInFor('/orders?a=1&b=2')],
    ['/docs/7', signInFor('/docs/7')],
    ['/orders?at=10:30;a,b&tags[]=x|y&sum=$5+1', signInFor('/orders?at=10:30;a,b&tags[]=x|y&sum=$5+1')],
    ['/Orders/?q=щётка', signInFor(`/Orders/?q=${encodeURIComponent('щётка')}`)],
  ])('%s — сервер сам ведёт на вход', async (path, location) => {
    for (const method of ['GET', 'HEAD']) {
      const { status, headers, html } = await visit(open.url + path, { method })
      expect({ status, location: headers.location, html }).toEqual({ status: 302, location, html: '' })
      expect(headers['cache-control']).toContain('no-store')
    }
  })

  test('the budget of a closed page measures its shell, not the way to sign-in', async () => {
    const { js } = await criticalPathBudget({
      host: open.url,
      path: '/orders',
      budgets: { js: 2_000_000, css: 1_000_000 },
    })
    expect(js.length).toBeGreaterThan(0)
  })

  test('пока браузер идёт на вход, форма уже рисуется', async () => {
    const portal = await fresh()
    await visit(`${portal.url}/orders`)
    await until(async () => (await ownDraws(portal)).length > 0)
    expect(await ownDraws(portal)).toEqual([`http://localhost${SIGN_IN}`])
  })

  test.each<[name: string, path: string, headers: Record<string, string>]>([
    ['cookie сессии есть, хоть и истекла', '/orders', STALE],
    ['приставка cookie другая', '/orders', { cookie: 'a=1; __Secure-panel.session_token=x' }],
    ['страница открыта всем', '/about', {}],
    ['открытая среди закрытых', '/docs/intro', {}],
    ['открыта настройкой, а не самой страницей', '/help', {}],
    ['адреса нет', '/unknown', {}],
    ['не страница, а ручка', '/hook', {}],
    ['неизвестная ручка', '/api/unknown', {}],
    ['файл', '/foreign.js', {}],
    ['не открытие страницы', '/orders', { accept: '*/*' }],
    ['a refusal of Better Auth to be told', '/?error=access_denied', {}],
    ['a load that is tried again', '/orders?sdg-retry=chunk', {}],
  ])('не уводит: %s', async (_name, path, headers) => {
    const [now, before] = await Promise.all([
      visit(open.url + path, { headers }),
      visit(closed.url + path, { headers }),
    ])
    expect(now.status).not.toBe(302)
    expect(now.status).toBe(before.status)
    expect(difference(now, before)).toBeUndefined()
  })
})

describe('карточка без скриптов', () => {
  test('в ней ровно свой скрипт, а чужих нет, кто бы и когда их ни вставил', async () => {
    await documentPage(`${open.url}/cards/1`, { text: 'Карточка 1', scripts: ['title'] })
    const { html } = await visit(`${open.url}/cards/1`)
    expect(html).not.toMatch(/foreign\.js|isForeign|data-nuxt-stack|rel="(?:manifest|modulepreload|prefetch)"/u)
    expect(html).toContain('<title>Карточка 1 · my-app</title>')
    expect(html).toContain('<meta name="description" content="Карточка 1">')
    expect(html).toContain('rel="icon"')
    expect(html).toMatch(/<link rel="stylesheet"[^>]*entry/u)
    expect(html).toContain('max-width:321px')
  })

  test('имя со словом <script> страницу не съедает', async () => {
    await documentPage(`${open.url}/cards/tag`, { text: 'ООО <script> & Ко', scripts: ['title'] })
  })

  test.each([
    ['данных нет', '/cards/missing', 404, 'Ошибка 404: Карточки нет'],
    ['код страницы упал', '/cards/crash', 500, 'Ошибка 500'],
    ['адреса под ней нет', '/cards/1/files', 404, 'Ошибка 404'],
  ])('ошибку рисует тоже сервер и тоже без скриптов: %s', async (_name, path, status, text) => {
    await documentPage(open.url + path, { status, text })
  })

  test('страница, которой скрипты запретило правило проекта, скриптов пакета тоже не получает', async () => {
    const { html } = await visit(`${closed.url}/print`)
    expect(html).toContain('id="__nuxt"')
    expect(html).not.toContain('data-nuxt-stack')
  })

  test('вошедшему — та же карточка', async () => {
    const [guest, person] = await Promise.all([
      visit(`${open.url}/cards/1`),
      visit(`${open.url}/cards/1`, { headers: STALE }),
    ])
    expect(person).toEqual({ ...guest, headers: expect.anything() })
  })
})

describe('проверка для проектов', () => {
  test('карточка с приложением краснеет и называет всё, что не так', async () => {
    await expect(documentPage(`${closed.url}/cards/1`, { text: 'Карточка 1' })).rejects.toThrow(
      /нет <title>\n.*нет текста «Карточка 1»\n.*скрипты \[.*\n.*файлы приложения: \/_nuxt\//u,
    )
    await expect(documentPage(`${open.url}/cards/missing`, { text: 'Карточка' })).rejects.toThrow('код 404 вместо 200')
  })

  test('вход, который рисует браузер, краснеет', async () => {
    await expect(formPage(closed.url + SIGN_IN)).rejects.toThrow('в HTML нет поля ввода')
  })

  test('check:live reads the drawn form of the site, and a form left undrawn is its failure', async () => {
    const line = async ({ url }: Portal) =>
      (await checkLive(dirs[0]!, [url])).checks.find(({ name }) => name === 'drawn form')
    expect(await line(open)).toEqual({ name: 'drawn form', state: 'ok', detail: SIGN_IN })
    expect(await line(closed)).toMatchObject({
      state: 'failed',
      detail: expect.stringContaining('в HTML нет поля ввода'),
    })
  })
})

describe('остальные адреса — как без openPages, до последнего байта', () => {
  test.each<[name: string, path: string, status: number, headers?: Record<string, string>]>([
    ['открытая страница', '/about', 200],
    ['закрытая у вошедшего', '/', 200, STALE],
    ['страница, которая падает', '/broken', 200],
    ['неизвестный адрес у гостя', '/unknown', 404],
    ['неизвестный адрес у вошедшего', '/unknown?a=1', 404, STALE],
    ['сбой ручки', '/api/broken', 500],
    ['неизвестный файл', '/unknown.png', 404],
  ])('%s', async (_name, path, status, headers = {}) => {
    const [now, before] = await Promise.all([
      visit(open.url + path, { headers }),
      visit(closed.url + path, { headers }),
    ])
    expect(before.status).toBe(status)
    expect(now.status).toBe(status)
    expect(difference(now, before)).toBeUndefined()
    const { date: _date, 'x-app-build-id': _build, 'content-length': _length, ...rest } = now.headers
    expect(before.headers).toMatchObject(rest)
  })
})

describe.each(engines)('$name', ({ name, launch }) => {
  let browser: Browser
  const tabs: { context: { close: () => Promise<void> } }[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterEach(async () => {
    await Promise.all(tabs.splice(0).map(({ context }) => context.close()))
  })
  afterAll(() => browser.close())

  async function tab(...args: [options?: Parameters<typeof openTab>[2], portal?: Portal]) {
    const opened = await openTab(browser, args[1] ?? open, args[0])
    tabs.push(opened)
    return opened
  }
  const field = (page: Page) => page.getByLabel('Электронная почта')
  const submit = (page: Page) => page.getByRole('button', { name: 'Получить код' })
  const cells = (page: Page) => page.locator('input[autocomplete="one-time-code"]')
  const heading = (page: Page, text: string) => page.getByRole('heading', { name: text, exact: true })
  const person = (role: string): string => `${role}-${name}@example.com`

  /** The code from the sign-in screen. */
  async function enterCode(page: Page, email: string): Promise<void> {
    await page.getByText(`Код отправлен на ${email}`).waitFor()
    await cells(page).first().click()
    await page.keyboard.type(await codeOf(open.url, email))
  }

  test('форма видна до приложения, а оно запускается поверх без расхождений', async () => {
    const { page, holdApp, open: go, started: live, problems, requests } = await tab()
    const app = await holdApp()
    await go(SIGN_IN)
    await field(page).waitFor()
    const before = await field(page).elementHandle()
    app.release()
    await live()
    expect(await before.evaluate((node) => node.isConnected)).toBe(true)
    expect(await page.title()).toBe('Вход · my-app')
    expect(problems).toEqual([])
    /* The early request left together with the HTML, and the app does not send its own. */
    expect(requests.filter((path) => path === '/api/auth/get-session')).toHaveLength(1)
  })

  test('форму видно раньше, чем приехал код: сам Safari ждал бы его с пустым экраном', async () => {
    const { page, holdApp, open: go } = await tab()
    const app = await holdApp()
    await go(SIGN_IN)
    await page.waitForFunction(() =>
      performance.getEntriesByType('paint').some((entry) => entry.name === 'first-contentful-paint'),
    )
    app.release()
  })

  test('the code does not come: the form says so and offers to refresh, and falls silent once the app has started', async () => {
    const { page, holdApp, open: go, started: live } = await tab()
    const app = await holdApp()
    await go(SIGN_IN)
    const late = page.getByText('Загрузка идёт дольше обычного')
    const button = submit(page)
    await late.waitFor({ state: 'attached' })
    expect(await late.isVisible()).toBe(false)
    const { y } = (await button.boundingBox())!

    /* Eight seconds are the affair of CSS: the page clock of the test does not move them. */
    const delays = await late.evaluate((line) =>
      line.getAnimations().map((animation) => {
        const { delay } = animation.effect!.getTiming()
        animation.finish()
        return delay
      }),
    )
    expect(delays).toEqual([8000])
    expect(await late.isVisible()).toBe(true)
    expect(await page.getByRole('link', { name: 'обновите страницу' }).getAttribute('href')).toBe('')

    app.release()
    await live()
    await late.waitFor({ state: 'detached' })
    expect((await button.boundingBox())!.y).toBe(y)
  })

  test.each([
    ['after a click in the field', true],
    ['with no click at all: the drawn field takes the keys', false],
  ])('typed before the start stays, %s, the cursor does not jump and the code goes there', async (_name, isClicked) => {
    const email = person(isClicked ? 'typed' : 'unclicked')
    const storage = { 'nuxt-stack:last-email': 'other@example.com' }
    const { page, holdApp, open: go, started: live } = await tab({ storage })
    const app = await holdApp()
    await go(SIGN_IN)
    if (isClicked) {
      await field(page).click()
    } else {
      await field(page).waitFor()
      /* A browser focuses with a frame of its own, after the field is in the document. */
      await page
        .waitForFunction(() => document.activeElement?.getAttribute('name') === 'email', undefined, { timeout: 5_000 })
        .catch(() => {})
    }
    await page.keyboard.type(email.replace('@', ''))
    for (const _letter of 'example.com') await page.keyboard.press('ArrowLeft')
    /* Enter before startup does nothing: no request, no navigation. */
    await page.keyboard.press('Enter')
    expect(await submit(page).isDisabled()).toBe(true)
    app.release()
    await live()
    await page.keyboard.type('@')
    expect(await field(page).inputValue()).toBe(email)
    expect(new URL(page.url()).search).toBe('')
    await page.keyboard.press('Enter')
    await enterCode(page, email)
    await heading(page, 'Главная').waitFor()
  })

  test("a finger's screen: the drawn field gives the focus back at the start, one that was pressed keeps it", async () => {
    for (const isPressed of [false, true]) {
      const { page, holdApp, open: go, started: live } = await tab({ hasTouch: true })
      /* Playwright runs code as a gesture of the person: here only a press is one. */
      await page.addInitScript(() => {
        const userActivation = { hasBeenActive: false }
        addEventListener('pointerdown', () => (userActivation.hasBeenActive = true), true)
        Object.defineProperty(navigator, 'userActivation', { value: userActivation })
      })
      const app = await holdApp()
      await go(SIGN_IN)
      await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'email')
      if (isPressed) await field(page).tap()
      app.release()
      await live()
      await page.waitForTimeout(300)
      const isFocused = await field(page).evaluate((element) => element === document.activeElement)
      expect(isFocused, isPressed ? 'pressed' : 'not pressed').toBe(isPressed)
    }
  })

  test('a retried load gets the shell, and its marker does not come back to the address', async () => {
    const { page, open: go, started: live } = await tab()
    await go(`${SIGN_IN}?sdg-retry=entry`)
    await live()
    await field(page).waitFor()
    expect(new URL(page.url()).search).toBe('')
  })

  test('подставленное менеджером паролей до запуска годится: кнопка включается и отправляет', async () => {
    const email = person('filled')
    const { page, holdApp, open: go } = await tab()
    const app = await holdApp()
    await go(SIGN_IN)
    await field(page).evaluate((input, value) => {
      Reflect.set(input, 'value', value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }, email)
    app.release()
    await submit(page).click()
    await page.getByText(`Код отправлен на ${email}`).waitFor()
  })

  test('ничего не набрано — подставлен прошлый адрес', async () => {
    const { page, holdApp, open: go } = await tab({ storage: { 'nuxt-stack:last-email': 'last@example.com' } })
    const app = await holdApp()
    await go(SIGN_IN)
    await field(page).waitFor()
    app.release()
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[name="email"]')?.value !== '')
    expect(await field(page).inputValue()).toBe('last@example.com')
    expect(await submit(page).isEnabled()).toBe(true)
  })

  test.each([
    ['ничего не набрал', '', true],
    ['начал набирать тот же адрес', 'sent@', true],
    ['typed the same address in full', 'sent@example.com', true],
    ['набирает другой', 'new@', false],
    ['put a typo right, and it is the beginning of the wrong one', 'sent@example.co', false],
  ])('код уже ушёл, а он %s', async (_name, typed, isCodeStep) => {
    const {
      page,
      holdApp,
      open: go,
      started: live,
    } = await tab({
      storage: { 'nuxt-stack:sent-code': `${Date.now()} sent@example.com` },
    })
    const app = await holdApp()
    await go(SIGN_IN)
    await field(page).click()
    await page.keyboard.type(typed)
    app.release()
    await live()
    if (isCodeStep) await page.getByText('Код отправлен на sent@example.com').waitFor()
    else expect(await field(page).inputValue()).toBe(typed)
    expect(await cells(page).count()).toBe(isCodeStep ? 6 : 0)
  })

  test('переход на вход внутри приложения: поле прежней страницы за набранное не принимается', async () => {
    const { page, open: go } = await tab()
    await go('/about')
    await page.getByRole('link', { name: 'Войти' }).click()
    await submit(page).waitFor()
    expect(await field(page).inputValue()).toBe('')
  })

  test('гость с закрытой страницы: вход, код и снова та же страница, а её саму до входа не качали', async () => {
    const email = person('guest')
    const { page, documents, open: go, started: live } = await tab()
    await go('/orders?a=1&b=2')
    await live()
    await field(page).fill(email)
    await submit(page).click()
    await enterCode(page, email)
    await heading(page, 'Заказы').waitFor()
    expect(new URL(page.url()).search).toBe('?a=1&b=2')
    expect(documents).toEqual(['/orders?a=1&b=2', signInFor('/orders?a=1&b=2')])
  })

  test('вошедший на странице входа уходит, куда шёл; истёкшая сессия кончается формой, а не кругом', async () => {
    const signed = await tab({ session: await signUp(open.url, person('signed')) })
    await signed.open(`${SIGN_IN}?redirect=/orders`)
    await heading(signed.page, 'Заказы').waitFor()

    const stale = await tab({ session: 'stale.signature' })
    await stale.open('/orders')
    await field(stale.page).waitFor()
    await stale.started()
    expect(new URL(stale.page.url()).searchParams.get('redirect')).toBe('/orders')
    expect(stale.documents).toEqual(['/orders'])
  })

  test('неизвестный адрес: гость видит вход, вошедший — «не найдено», и рисует это браузер', async () => {
    const guest = await tab()
    await guest.open('/unknown')
    await field(guest.page).waitFor()
    expect(new URL(guest.page.url()).searchParams.get('redirect')).toBe('/unknown')

    const signed = await tab({ session: await signUp(open.url, person('lost')) })
    await signed.open('/unknown')
    await signed.page.getByText('Ошибка 404').waitFor()
    expect(new URL(signed.page.url()).pathname).toBe('/unknown')
  })

  test('страница, которая падает, показывает свою ошибку', async () => {
    const { page, open: go } = await tab()
    await go('/broken')
    await page.getByText('Ошибка 500: Страница упала').waitFor()
  })

  test('карточка: исполняется только свой скрипт, код приложения не запрошен', async () => {
    const { page, requests, open: go } = await tab()
    await go('/cards/1')
    await page.waitForFunction(() => document.title === 'свой скрипт')
    await page.waitForLoadState('load')
    expect(await page.evaluate('window.isForeign')).toBeUndefined()
    expect(requests.filter((path) => !path.endsWith('.css') && !path.startsWith('data:'))).toEqual(['/logo.svg'])
  })

  test('ссылка из приложения открывает карточку полной загрузкой и заранее её не качает', async () => {
    const { page, documents, requests, open: go } = await tab({ session: await signUp(open.url, person('link')) })
    await go('/')
    const link = page.getByRole('link', { name: 'Карточка' })
    await link.hover()
    await page.waitForLoadState('networkidle')
    expect(requests.filter((path) => path.includes('/cards/'))).toEqual([])
    await link.click()
    await heading(page, 'Карточка 1').waitFor()
    expect(documents).toEqual(['/', '/cards/1'])
    expect(await page.evaluate('window.isMounted')).toBeUndefined()
  })

  test('повторный визит на медленном телефоне, когда код уже в кеше, запускается каждый раз', async () => {
    const { page, problems, open: go, started: live } = await tab()
    await go(SIGN_IN)
    await live()
    if (name === 'chromium') {
      const client = await page.context().newCDPSession(page)
      await client.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    }
    for (const _visit of Array.from({ length: 5 })) {
      await go('/orders')
      await live()
      expect(await field(page).isVisible()).toBe(true)
    }
    expect(problems).toEqual([])
  })
})
