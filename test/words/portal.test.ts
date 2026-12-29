import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Browser, BrowserContext, Page } from 'playwright-core'

import { PAGE_UNREACHABLE_EVENT } from '../../src/deploy-guard/events.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { type Portal, startPortal } from './portal.ts'

/* A portal with `@nuxtjs/i18n` in a production build: what the package says is in the language of the page, before the app starts too. */
setDefaultTimeout(120_000)

/* The functions of the fixture's first page. */
declare const ask: (what: string, bytes?: number) => Promise<void>
declare const reread: () => Promise<void>

let portal: Portal
let open: Portal
let english: Portal
beforeAll(async () => {
  ;[portal, open, english] = await Promise.all([
    startPortal('en,ru,es'),
    startPortal('en,ru,es', { FIXTURE_OPEN: '1' }),
    startPortal('en'),
  ])
}, 300_000)
afterAll(() => Promise.all([portal, open, english].map((one) => one?.stop())))

async function scriptsOf({ dir }: Portal): Promise<string> {
  const assets = join(dir, '.output/public/_nuxt')
  const files = (await readdir(assets)).filter((name) => name.endsWith('.js'))
  return (await Promise.all(files.map((name) => Bun.file(join(assets, name)).text()))).join('\n')
}

describe('what is in the build', () => {
  test('only the listed languages', async () => {
    const [three, one] = [await scriptsOf(portal), await scriptsOf(english)]
    for (const word of ['Get a code', 'Получить код', 'Obtener un código']) expect(three).toContain(word)
    expect(one).toContain('Get a code')
    for (const word of ['Получить код', 'Obtener un código', 'Не удалось загрузить данные'])
      expect(one).not.toContain(word)
  })

  test('with one language the page before the start has nothing to choose from', async () => {
    const html = await (await fetch(english.origin)).text()
    expect(html).toContain('Loading the page…')
    expect(html).not.toContain('document.cookie.match')
    expect(html).not.toMatch(/\p{Script=Cyrillic}/u)
  })
})

describe('the server', () => {
  const refusal = async (what: string) =>
    (await fetch(`${portal.origin}/api/refuse?what=${what}`, { method: 'POST' })).json()

  test('says our refusals in the default language of the portal', async () => {
    expect(await refusal('stale')).toMatchObject({
      message: 'Someone else has changed this record. Reload the data and try again.',
      data: { code: 'STALE_RECORD' },
    })
  })

  test('a letter is in the language it was asked for, else in the default one', async () => {
    const spanish = await refusal('letter&language=es-MX')
    expect(spanish.subject).toBe('Código para iniciar sesión en my-app')
    expect(spanish.html).toContain('<html lang="es-MX">')
    expect((await refusal('letter')).html).toContain('<html lang="en-US">')
  })
})

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let problems: string[]
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  /** A tab of a person who has chosen `language` before. */
  async function tab(language?: string, { origin }: Portal = portal, locale = 'en-US'): Promise<void> {
    context = await browser.newContext({ locale })
    if (language !== undefined) await context.addCookies([{ name: 'i18n_redirected', value: language, url: origin }])
    page = await context.newPage()
    page.setDefaultTimeout(15_000)
    problems = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource'))
        problems.push(message.text())
    })
  }
  const to = (language: string) => page.getByTestId(`to-${language}`).click()
  const sees = (text: string) => page.getByText(text, { exact: true }).waitFor()

  test('the sign-in form follows a switch, a refusal on the screen too', async () => {
    await tab()
    let answer: { status: number; json: object } = { status: 200, json: {} }
    await page.route('**/api/{send,verify}', (route) => route.fulfill(answer))
    await page.goto(`${portal.origin}/auth/signin`)
    await page.getByLabel('Email', { exact: true }).fill('user@example.com')
    await page.getByRole('button', { name: 'Get a code' }).click()
    /* The project's own words for ours. */
    await sees('Sent. Look in user@example.com')
    await sees('Nothing yet? Look in Spam')
    answer = { status: 400, json: { code: 'INVALID_OTP', message: 'Invalid OTP' } }
    await page.keyboard.type('012340')
    await sees('Wrong code')

    await to('ru')
    await sees('Неверный код')
    await sees('Код отправлен на user@example.com')
    await sees('Нет письма? Проверьте папку «Спам»')
    await page.getByRole('button', { name: /^Ещё раз через \d+ с$/u }).waitFor()

    await to('es')
    await sees('Código incorrecto')
    await sees('¿No le llegó? Revise la carpeta de spam')
    await page.getByRole('button', { name: 'Iniciar sesión' }).waitFor()
    expect(problems).toEqual([])
  })

  test('a refusal of Better Auth is said by its code', async () => {
    await tab('es')
    await page.route('**/api/send', (route) =>
      route.fulfill({ status: 403, json: { code: 'EMAIL_NOT_ALLOWED', message: 'We don’t have this email address' } }),
    )
    await page.goto(`${portal.origin}/auth/signin`)
    await page.getByLabel('Correo electrónico').fill('user@example.com')
    await page.keyboard.press('Enter')
    await page
      .getByRole('alert')
      .getByText('No tenemos este correo. Revise si hay un error o pida acceso al administrador')
      .waitFor()
  })

  test('our refusals are in the language of the page, those of the project in its own words, the rest is technical', async () => {
    await tab('es')
    await page.goto(portal.origin)
    await sees('A-1,A-2')
    const said = async (...asked: [string, number?]): Promise<string> => {
      await page.evaluate(([what, bytes]) => ask(what, bytes), asked)
      return page.getByTestId('refusal').innerText()
    }
    expect(await said('stale')).toBe('Otra persona modificó este registro. Actualice los datos e inténtelo de nuevo.')
    expect(await said('forbidden')).toBe('No tiene permiso para hacer esto')
    expect(await said('stale', 2 * 1024 * 1024)).toBe('La solicitud es demasiado grande: el servidor acepta hasta 1 MB')
    expect(await said('own')).toBe('Der Name ist vergeben')
    expect(await said('coded')).toBe('Truck 7 is taken')
    expect(await said('unmarked')).toBe('No se guardó')
    expect(await said('russian')).toBe('No se guardó')

    await page.route('**/api/refuse*', (route) => route.abort())
    expect(await said('own')).toBe('Sin conexión. Inténtelo de nuevo')
    await to('ru')
    await sees('Нет связи, попробуйте ещё раз')
  })

  test('the strip about an outage, its time in the way of the language', async () => {
    await tab()
    await page.clock.install({ time: new Date('2026-12-28T14:05:00') })
    let isDown = true
    await page.route('**/api/orders', (route) => (isDown ? route.fulfill({ status: 503, body: '' }) : route.continue()))
    await page.goto(portal.origin)
    const strip = page.getByRole('alert')
    await strip.getByText('Couldn’t load the data').waitFor()
    await strip.getByRole('button', { name: 'Try again' }).waitFor()
    await to('es')
    await page.clock.runFor(1000)
    await strip.getByText('No se pudieron cargar los datos').waitFor()
    isDown = false
    await strip.getByRole('button', { name: 'Reintentar' }).click()
    await sees('A-1,A-2')

    isDown = true
    await page.evaluate(() => reread())
    await page.clock.runFor(1000)
    await strip.getByText(/^Los datos no se actualizan\. Última vez: 02:05 p\.\s?m\.$/u).waitFor()
    await to('en')
    await page.clock.runFor(1000)
    await strip.getByText(/^The data has not been updated since 02:05\sPM$/u).waitFor()
  })

  test('a new version: the words are the project’s, a page that did not open is ours', async () => {
    await tab('ru')
    await page.goto(portal.origin)
    await sees('A-1,A-2')
    await page.route('**/builds/latest.json*', (route) => route.fulfill({ json: { id: 'next', timestamp: 1 } }))
    await page.route(`${portal.origin}/`, (route) =>
      route.request().method() === 'HEAD' ? route.fulfill({ headers: { 'x-app-build-id': 'next' } }) : route.continue(),
    )
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await sees('Вышла новая версия')
    await page.evaluate(
      (name) => window.dispatchEvent(new CustomEvent(name, { detail: { retry: () => {}, isHeld: false } })),
      PAGE_UNREACHABLE_EVENT,
    )
    await sees('Страница не открылась')
    await sees('Сервер не отвечает.')
  })

  test('the page gate: our words in the language, the project’s as they are', async () => {
    await tab('es')
    await page.addInitScript(() => localStorage.setItem('is-signed-in', ''))
    await page.goto(`${portal.origin}/reports`)
    await sees('403: No tiene acceso a esto')
    await page.goto(`${portal.origin}/salaries`)
    await sees('403: Ask Ann for access')
  })

  describe('before the app starts', () => {
    const LOADING = [
      [undefined, 'Loading', 'reload the page'],
      ['ru', 'Загрузка', 'обновите страницу'],
      ['es', 'Cargando', 'actualícela'],
      /* A cookie of a language the portal has dropped. */
      ['de', 'Loading', 'reload the page'],
    ] as const

    test.each(LOADING)('cookie %s: the loading screen', async (language, label, link) => {
      await tab(language)
      await page.route(/\/_nuxt\/[^/]+\.js$/u, () => new Promise(() => {}))
      await page.goto(portal.origin, { waitUntil: 'commit' })
      const screen = page.locator('[data-sdg-loading]')
      await screen.waitFor()
      expect(await screen.getAttribute('aria-label')).toBe(label)
      expect(await screen.locator('a').textContent()).toBe(link)
    })

    test.each([
      [undefined, 'The page didn’t load', 'Reload'],
      ['es', 'La página no se cargó', 'Actualizar'],
    ])('cookie %s: the page that did not load', async (language, title, button) => {
      await tab(language)
      await page.route(/\/_nuxt\/[^/]+\.js$/u, (route) => route.abort())
      await page.goto(portal.origin, { waitUntil: 'commit' })
      await page.getByRole('dialog', { name: title }).getByRole('button', { name: button }).waitFor()
    })

    test.each([
      [undefined, 'This browser is too old', 'Copy the link'],
      ['ru', 'Браузер устарел', 'Скопировать ссылку'],
    ])('cookie %s: a browser without import maps', async (language, title, button) => {
      await tab(language)
      await page.addInitScript(() => {
        HTMLScriptElement.supports = () => false
      })
      await page.goto(portal.origin, { waitUntil: 'commit' })
      await page.getByRole('dialog', { name: title }).getByRole('button', { name: button }).waitFor()
    })
  })

  describe('sign-in as ready HTML', () => {
    test.each([
      [undefined, 'en-US', 'Get a code', 'Email'],
      ['es', 'en-US', 'Obtener un código', 'Correo electrónico'],
      ['de', 'en-US', 'Get a code', 'Email'],
      /* The first visit: the module takes the browser's language, and the page has to be drawn in it. */
      [undefined, 'ru-RU', 'Получить код', 'Электронная почта'],
      [undefined, 'fr-FR', 'Get a code', 'Email'],
    ])('cookie %s, browser %s', async (language, locale, button, field) => {
      const headers = {
        accept: 'text/html',
        'accept-language': `${locale},de;q=0.5`,
        ...(language !== undefined && { cookie: `i18n_redirected=${language}` }),
      }
      const html = await (await fetch(`${open.origin}/auth/signin`, { headers })).text()
      expect(html).toContain(button)
      await tab(language, open, locale)
      await page.goto(`${open.origin}/auth/signin`)
      /* The light over the title comes with the app: from here on the page is the tab's own. */
      await page.locator('.shine').waitFor()
      await page.getByRole('button', { name: button }).waitFor()
      await page.getByLabel(field, { exact: true }).fill('user@example.com')
      await page.getByRole('button', { name: button, disabled: false }).waitFor()
      expect(problems).toEqual([])
    })
  })
})
