import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Browser, BrowserContext, Page } from 'playwright-core'

import { PAGE_UNREACHABLE_EVENT } from '../../src/deploy-guard/events.ts'
import { failures, version } from '../../src/test/inspect/steps/failures.ts'
import { WINDOWS } from '../../src/test/inspect/visit.ts'
import { openWindow } from '../../src/test/inspect/window.ts'
import signIn from '../../src/words/sign-in/en.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { type Portal, startPortal } from './portal.ts'

/* A portal with `@nuxtjs/i18n` in a production build: what the package says is in the language of the page, before the app starts too. */
setDefaultTimeout(120_000)

/* The functions of the fixture's first page. */
declare const ask: (what: string, bytes?: number) => Promise<void>
declare const reread: () => Promise<void>
declare const fail: (text: string) => void
/* Of its form. */
declare const colleague: (phone: string) => void
declare const upload: () => Promise<void>
declare const refuse: (what: string) => Promise<void>

let portal: Portal
let open: Portal
let english: Portal
let guessing: Portal
let russian: Portal
beforeAll(async () => {
  ;[portal, open, english, guessing, russian] = await Promise.all([
    startPortal('en,ru,es,de'),
    startPortal('en,ru,es,gb,de', { FIXTURE_OPEN: '1' }),
    startPortal('en'),
    startPortal('en,ru,es', {
      FIXTURE_OPEN: '1',
      FIXTURE_DETECT: JSON.stringify({ useCookie: false, fallbackLocale: 'es' }),
    }),
    startPortal(''),
  ])
}, 600_000)
afterAll(() => Promise.all([portal, open, english, guessing, russian].map((one) => one?.stop())))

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

describe.each(engines)('$name', ({ name: engine, launch }) => {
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
  /** Whole, or as a part of the line with this `data-testid`. */
  const sees = (text: string, line?: string) =>
    (line === undefined ? page.getByText(text, { exact: true }) : page.getByTestId(line).getByText(text)).waitFor()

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
    let message = signIn.refusals.EMAIL_NOT_ALLOWED
    await page.route('**/api/send', (route) =>
      route.fulfill({ status: 403, json: { code: 'EMAIL_NOT_ALLOWED', message } }),
    )
    await page.goto(`${portal.origin}/auth/signin`)
    await page.getByLabel('Correo electrónico').fill('user@example.com')
    await page.keyboard.press('Enter')
    await page
      .getByRole('alert')
      .getByText('Este correo no está registrado. Revise si hay un error o pida acceso al administrador')
      .waitFor()

    /* A hook of the project under the same code has its own words. */
    message = 'Drivers sign in through the app'
    await page.keyboard.press('Enter')
    await page.getByRole('alert').getByText(message).waitFor()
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
    expect(await said('borrowed')).toBe('Reload the route sheet')
    expect(await said('search')).toBe('Pick a depot first')
    expect(await said('file')).toBe('Scan the page again')
    expect(await said('unmarked')).toBe('No se guardó')
    expect(await said('russian')).toBe('No se guardó')

    /* Ours, thrown in the tab and marked by nobody. */
    await page.evaluate(() => fail('This record already exists'))
    await sees('Este registro ya existe')
    await page.evaluate(() => fail('Truck is undefined'))
    await sees('No se guardó')
    await to('en')
    expect(await said('stale', 2 * 1024 * 1024)).toBe('Too big, 1 MB at most')
    await to('es')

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
    await strip.getByText(/^Los datos no se están actualizando\. Última actualización: 02:05 p\.\s?m\.$/u).waitFor()
    await to('en')
    await page.clock.runFor(1000)
    await strip.getByText(/^The data has not been updated since 02:05\sPM$/u).waitFor()
  })

  test('a list, its filters and its refusals follow the language, numbers and days too', async () => {
    await tab()
    /* On the islands of `zone` it is the next day already. */
    await page.clock.install({ time: new Date('2026-12-28T20:00:00Z') })
    await page.goto(`${portal.origin}/list?dayFrom=2026-12-01&milesMin=1234.5`)
    await sees('Showing 50 of 12,363')
    await sees('from 12/1/2026')
    await sees('from 1,234.5')
    await page.getByTestId('drivers').getByText('Couldn’t load the list|Try again').waitFor()
    await page.getByRole('button', { name: 'Truck, ascending' }).waitFor()
    await page.getByRole('checkbox', { name: 'Select row 1', exact: true }).click()
    await page.getByText('Selected: 1').waitFor()

    await page.getByRole('button', { name: 'Miles from 1,234.5' }).click()
    const from = page.getByRole('spinbutton', { name: 'From' })
    const left = async (): Promise<string> => {
      await page.getByRole('spinbutton', { name: 'To' }).focus()
      /* The field writes its number once more in the next frame: nobody types that fast. */
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      return from.inputValue()
    }
    const typed = async (text: string): Promise<string> => {
      await from.selectText()
      await from.pressSequentially(text)
      return left()
    }
    expect(await typed('2.5')).toBe('2.5')
    /* A comma out of another habit; before three digits it is that of thousands. */
    expect(await typed('2,5')).toBe('2.5')
    expect(await typed('1234,56')).toBe('1,234.56')
    expect(await typed('-0,25')).toBe('-0.25')
    expect(await typed('1,234,5')).toBe('12,345')
    expect(await typed('1,234.5')).toBe('1,234.5')
    /* Once read, the comma is the field's own and says nothing. */
    expect(await typed('1,234')).toBe('1,234')
    await from.press('End')
    await from.press('Backspace')
    expect(await left()).toBe('123')
    await from.selectText()
    await from.pressSequentially('2,5')
    await from.press('Enter')
    await sees('from 2.5')

    await to('ru')
    await sees('Показано 50 из 12 363')
    await sees('от 01.12.2026')
    await sees('от 2,5')
    await page.getByTestId('drivers').getByText('Не удалось загрузить список|Повторить').waitFor()
    await page.getByRole('button', { name: 'Truck, по возрастанию' }).waitFor()

    await to('es')
    await sees('Se muestran 50 de 12,363')
    await sees('desde 1/12/2026')
    await page.getByRole('button', { name: 'Miles desde 2.5' }).click()
    expect(await page.getByRole('spinbutton', { name: 'Desde' }).inputValue()).toBe('2.5')
    await page.keyboard.press('Escape')

    /* The week of Mexico and of the States starts on Sunday, and the days are those of the zone. */
    await page.getByRole('button', { name: 'Day desde 1/12/2026' }).click()
    expect(await page.locator('[data-slot=headCell]').first().innerText()).toMatch(/^d/iu)
    await page.getByRole('button', { name: 'Hoy', exact: true }).click()
    await page.getByTestId('asked').getByText('"dayFrom":"2026-12-29","dayTo":"2026-12-29"').waitFor()

    /* The calendar is at one with the presets about today, the clock of the person says the day before. */
    await page.getByRole('button', { name: 'Quitar el filtro Day' }).click()
    await page.getByRole('button', { name: 'Agregar filtro' }).click()
    await page.getByTestId('mega-filter-option-day').click()
    const marked = page.locator('.period [data-slot=cellTrigger]:not([data-outside-view]) .today')
    await marked.waitFor()
    expect(await marked.innerText()).toBe('29')
    const looks = (day: string) =>
      page
        .locator('.period [data-slot=cellTrigger]:not([data-outside-view])')
        .getByText(day, { exact: true })
        .first()
        .evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element).fontWeight])
    expect(await looks('28')).toEqual(await looks('27'))
    expect(await looks('29')).not.toEqual(await looks('27'))
    expect(await page.locator('.period [data-slot=cellTrigger][tabindex="0"]').innerText()).toBe('29')

    await page.goto(`${portal.origin}/list?state=free`)
    await sees('No se encontró nada')
    await page.getByRole('button', { name: 'Borrar la búsqueda y los filtros' }).waitFor()
    await page.goto(`${portal.origin}/list?ready=true`)
    await sees('Hay un error en esta búsqueda. Borre la búsqueda y los filtros.')
    await to('en')
    await sees('Something is wrong with this search. Clear the search and filters.')
    expect(problems).toEqual([])
  })

  test('an empty list says so in the present language', async () => {
    await tab()
    await page.route('**/api/trucks*', (route) =>
      route.fulfill({ json: { data: [], nextCursor: null, totalItems: 0 } }),
    )
    await page.goto(`${portal.origin}/list`)
    await sees('Nothing here yet')
    await to('es')
    await sees('Todavía no hay nada aquí')
  })

  test('a language the package does not have: our words are English, days and numbers are its own', async () => {
    await tab('de')
    await page.goto(`${portal.origin}/list?dayFrom=2026-12-01&milesMin=1234.5`)
    await sees('Showing 50 of 12.363')
    await sees('from 1.12.2026')
    await page.getByRole('button', { name: 'Miles from 1.234,5' }).click()
    const from = page.getByRole('spinbutton', { name: 'From' })
    await from.selectText()
    await from.pressSequentially('2.5')
    await from.press('Enter')
    await sees('from 2,5')
    await page.getByRole('button', { name: 'Day from 1.12.2026' }).click()
    expect(await page.locator('[data-slot=headCell]').first().innerText()).toMatch(/^m/iu)
    expect(problems).toEqual([])
  })

  test('a disputed field, files and people', async () => {
    await tab()
    await page.goto(`${portal.origin}/edit`)
    const failure = page.getByTestId('failure')
    await page.getByLabel('Phone').fill('300')
    await page.evaluate(() => colleague('200'))
    await sees('New value: 200')
    await page.getByRole('button', { name: 'Save' }).click()
    /* Not the words of the code it borrows: reloading would lose what was typed. */
    await failure.getByText(/^Someone changed the same fields .* save again to keep yours\.$/u).waitFor()
    await sees('You can’t block yourself', 'people')
    await sees('The file “a.txt” won’t work here. Allowed: PNG or PDF', 'file')

    await to('es')
    await failure.getByText(/^Otra persona cambió los mismos campos/u).waitFor()
    await page.getByRole('button', { name: 'Usar este' }).click()
    await sees('El valor nuevo ya está en el campo')
    await sees('No puede bloquearse a sí mismo', 'people')
    await sees('El archivo «b.png» pesa más de 1 MB', 'file')
    await page.getByRole('button', { name: 'Tema oscuro' }).waitFor()
    /* The server refuses by the same rule, in its own language. */
    await page.evaluate(() => refuse('ticket'))
    await failure.getByText('El archivo «c.txt» no sirve aquí. Se permite: PNG o PDF').waitFor()
    await to('ru')
    await failure.getByText('Файл «c.txt» не подходит: нужен PNG или PDF').waitFor()
    await to('es')
    await page.route('**/storage', (route) => route.abort())
    await page.evaluate(() => upload())
    await failure.getByText('El archivo «a.png» no se subió. Inténtelo de nuevo').waitFor()
    await to('en')
    await failure.getByText('The file “a.png” didn’t upload. Try again').waitFor()
    expect(problems).toEqual([])
  })

  test('without the module all of it is in Russian', async () => {
    await tab(undefined, russian)
    await page.goto(`${russian.origin}/list?dayFrom=2026-12-01&milesMin=1234.5`)
    await sees('Показано 50 из 12 363')
    await sees('от 01.12.2026')
    await sees('от 1 234,5')
    await page.getByTestId('drivers').getByText('Не удалось загрузить список|Повторить').waitFor()
    await page.getByRole('button', { name: 'Добавить фильтр' }).click()
    await sees('да или нет')
    await sees('Запоминать фильтры')
    await page.goto(`${russian.origin}/edit`)
    await page.getByLabel('Phone').fill('300')
    await page.evaluate(() => colleague('200'))
    await sees('Новый вариант: 200')
    await page.getByRole('button', { name: 'Save' }).click()
    await page
      .getByTestId('failure')
      .getByText(/^Пока вы правили, .* чтобы оставить свой\.$/u)
      .waitFor()
    await sees('Нельзя заблокировать себя', 'people')
    await sees('Файл «a.txt» не подходит: нужен PNG или PDF', 'file')
    await page.evaluate(() => refuse('ticket'))
    await page.getByTestId('failure').getByText('Файл «c.txt» не подходит: нужен PNG или PDF').waitFor()
    await page.goto(`${russian.origin}/auth/signin`)
    await page.getByLabel('Электронная почта', { exact: true }).fill('user@example.com')
    await page.getByRole('button', { name: 'Получить код', disabled: false }).waitFor()
    expect(problems).toEqual([])
  })

  test.each([
    ['ru', 'Вышла новая версия', 'Страница не открылась', 'Сервер не отвечает.'],
    ['en', 'A new version is out', 'The page didn’t open', 'The server is not responding.'],
    ['es', 'Hay una versión nueva', 'La página no se abrió', 'El servidor no responde.'],
  ])('%s: a new version and a page that did not open are told in the language', async (language, out, title, why) => {
    await tab(language)
    await page.goto(portal.origin)
    await sees('A-1,A-2')
    await page.route('**/builds/latest.json*', (route) => route.fulfill({ json: { id: 'next', timestamp: 1 } }))
    await page.route(`${portal.origin}/`, (route) =>
      route.request().method() === 'HEAD' ? route.fulfill({ headers: { 'x-app-build-id': 'next' } }) : route.continue(),
    )
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await sees(out)
    await page.evaluate(
      (name) => window.dispatchEvent(new CustomEvent(name, { detail: { retry: () => {}, isHeld: false } })),
      PAGE_UNREACHABLE_EVENT,
    )
    await sees(title)
    await sees(why)
  })

  test('the page gate: our words in the language, the project’s as they are', async () => {
    await tab('es')
    await page.addInitScript(() => localStorage.setItem('is-signed-in', ''))
    await page.goto(`${portal.origin}/reports`)
    await sees('403: No tiene acceso a esto')
    await page.goto(`${portal.origin}/salaries`)
    await sees('403: Ask Ann for access')
  })

  test.if(engine === 'chromium').each(['en', 'es'])(
    'the inspection hears the words of the page: %s',
    async (language) => {
      await tab()
      const window = await openWindow(browser, {
        origin: portal.origin,
        foreign: /^https?:\/\/(?!127\.0\.0\.1)/u,
        ...WINDOWS['телефон с часами'],
        session: {
          cookies: [
            {
              name: 'i18n_redirected',
              value: language,
              domain: '127.0.0.1',
              path: '/',
              expires: -1,
              httpOnly: false,
              secure: false,
              sameSite: 'Lax',
            },
          ],
          origins: [],
        },
      })
      try {
        await window.open('/')
        expect(await failures(window, '/')).toEqual([])
        window.faults = {}
        await window.open('/')
        expect(await version(window)).toBeDefined()

        /* Marked as `createAppError` or Better Auth does it, a text is for a person; the third one nobody has marked. */
        const faults = [{ data: { code: 'BUSY' } }, { code: 'BUSY' }, {}].map((mark, index) => ({
          ...mark,
          message: `Truck ${String(index)} is busy`,
        }))
        for (const json of faults) {
          await window.page.route('**/api/busy', (route) => route.fulfill({ status: 400, json }))
          await window.page.evaluate(async (text) => {
            await fetch('/api/busy')
            document.body.insertAdjacentHTML('beforeend', `<p role="alert">${text}</p>`)
          }, json.message)
        }
        await Bun.sleep(200)
        const unmarked = (await window.call('measure', 'open')).filter(({ rule }) => rule === 'текст сервера без метки')
        expect(unmarked.map(({ what }) => what)).toEqual(['Truck 2 is busy'])
      } finally {
        await window.page.context().close()
      }
    },
  )

  describe('before the app starts', () => {
    const LOADING = [
      [undefined, 'Loading', 'reload the page'],
      ['ru', 'Загрузка', 'обновите страницу'],
      ['es', 'Cargando', 'actualícela'],
      /* A cookie of a language the portal has dropped. */
      ['fr', 'Loading', 'reload the page'],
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

  test('of two kinds of English the page is drawn in the one the browser names', async () => {
    const drawnIn = async (accepted: string): Promise<string | undefined> => {
      const headers = { accept: 'text/html', 'accept-language': accepted }
      const html = await (await fetch(`${open.origin}/auth/signin`, { headers })).text()
      return /<html[^>]*\blang="(?<code>\w+)"/u.exec(html)?.groups?.code
    }
    expect(await drawnIn('en-GB,en;q=0.9')).toBe('gb')
    expect(await drawnIn('en-US,en-GB;q=0.9')).toBe('en')
    expect(await drawnIn('en-AU,en-GB;q=0.9')).toBe('en')
    await tab(undefined, open, 'en-GB')
    await page.goto(`${open.origin}/auth/signin`)
    await page.locator('.shine').waitFor()
    expect(await page.locator('html').getAttribute('lang')).toBe('gb')
    expect(problems).toEqual([])
  })

  describe('sign-in as ready HTML', () => {
    test.each<[string | undefined, string, string, string, (() => Portal)?]>([
      [undefined, 'en-US', 'Get a code', 'Email'],
      ['es', 'en-US', 'Obtener un código', 'Correo electrónico'],
      ['fr', 'en-US', 'Get a code', 'Email'],
      /* The first visit: the module takes the browser's language, and the page has to be drawn in it. */
      [undefined, 'ru-RU', 'Получить код', 'Электронная почта'],
      [undefined, 'fr-FR', 'Get a code', 'Email'],
      /* A choice that is not kept is still looked for, and `fallbackLocale` goes before the default. */
      [undefined, 'ru-RU', 'Получить код', 'Электронная почта', () => guessing],
      [undefined, 'fr-FR', 'Obtener un código', 'Correo electrónico', () => guessing],
    ])('cookie %s, browser %s', async (language, locale, button, field, at = () => open) => {
      const headers = {
        accept: 'text/html',
        'accept-language': `${locale},de;q=0.5`,
        ...(language !== undefined && { cookie: `i18n_redirected=${language}` }),
      }
      const html = await (await fetch(`${at().origin}/auth/signin`, { headers })).text()
      expect(html).toContain(button)
      await tab(language, at(), locale)
      await page.goto(`${at().origin}/auth/signin`)
      /* The light over the title comes with the app: from here on the page is the tab's own. */
      await page.locator('.shine').waitFor()
      await page.getByRole('button', { name: button }).waitFor()
      await page.getByLabel(field, { exact: true }).fill('user@example.com')
      await page.getByRole('button', { name: button, disabled: false }).waitFor()
      expect(problems).toEqual([])
    })
  })
})
