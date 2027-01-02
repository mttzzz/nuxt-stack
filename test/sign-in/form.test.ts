import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The sign-in page in a production build of a Nuxt UI project that configured nothing for it.
   otp.test.ts checks the form state; here it is what a person sees: keyboard, focus, wording, sizes
   and where the tab went. */
setDefaultTimeout(120_000)

const EMAIL = 'user@example.com'
const PHONE = { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/form'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  server = spawnServer(dir, {})
  origin = await listeningUrl(server)
})

afterAll(async () => {
  server.kill()
  await server.exited
  await removeFixture(dir)
})

/* Name of the build file that contains this text. */
async function chunkWith(text: string): Promise<string> {
  const assets = join(dir, '.output/public/_nuxt')
  for (const name of await readdir(assets)) {
    if (name.endsWith('.js') && (await Bun.file(join(assets, name)).text()).includes(text)) return name
  }
  throw new Error(`в сборке нет файла с текстом «${text}»`)
}

interface Answer {
  status?: number
  body?: object
  headers?: Record<string, string>
}

const cells = (page: Page) => page.locator('input[autocomplete="one-time-code"]')
const alert = (page: Page) => page.getByRole('alert')
/* A field that Nuxt UI has colored as an error. */
const redFields = (page: Page): Promise<number> => page.locator('input[class*="ring-error"]').count()
const focusedCell = (page: Page): Promise<number> =>
  cells(page).evaluateAll((inputs) => inputs.findIndex((input) => input === document.activeElement))
const typed = (page: Page): Promise<string> =>
  cells(page).evaluateAll((inputs) => inputs.map((input) => String(Reflect.get(input, 'value'))).join('|'))
/* Nuxt UI sets focus one tick after the field becomes visible: anything typed earlier would miss it. */
const focused = (page: Page, field: Locator): Promise<void> => field.and(page.locator(':focus')).waitFor()
async function toCode(page: Page): Promise<void> {
  await page.keyboard.type(EMAIL)
  await page.keyboard.press('Enter')
  await focused(page, cells(page).first())
  /* The cells take focus before the server responds, while the code step begins with the response. */
  await page.getByLabel('Электронная почта').waitFor({ state: 'detached' })
}

describe.each(engines)('$name', ({ name, launch }) => {
  let browser: Browser
  let context: BrowserContext
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  async function open(path = '/auth/signin', options: BrowserContextOptions = {}) {
    /* Not all engines have `isMobile`. */
    const { isMobile, ...rest } = options
    context = await browser.newContext({ ...rest, ...(name === 'chromium' && isMobile && { isMobile }) })
    const page = await context.newPage()
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource'))
        problems.push(message.text())
    })
    const calls: unknown[] = []
    const answers: Record<'send' | 'verify', Answer | 'cut'> = { send: {}, verify: {} }
    for (const kind of ['send', 'verify'] as const) {
      await page.route(`**/api/${kind}`, async (route) => {
        calls.push({ [kind]: route.request().postDataJSON() })
        const answer = answers[kind]
        if (answer === 'cut') return route.abort('connectionreset')
        return route.fulfill({ status: answer.status ?? 200, json: answer.body ?? {}, headers: answer.headers ?? {} })
      })
    }
    await page.goto(origin + path)
    if (!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)))
      await focused(page, page.getByLabel('Электронная почта'))
    return { page, calls, answers, problems }
  }

  test('с одной клавиатуры: адрес, код, и человек там, куда шёл', async () => {
    const { page, calls, problems } = await open('/auth/signin?redirect=/orders?tab=open')
    await toCode(page)
    expect(await page.getByText(`Код отправлен на ${EMAIL}`).isVisible()).toBe(true)
    expect(await page.getByText('Нет письма? Проверьте папку «Спам»').isVisible()).toBe(true)
    expect(await cells(page).first().getAttribute('inputmode')).toBe('numeric')
    expect(await focusedCell(page)).toBe(0)
    /* The sixth digit submits by itself; an Enter right after it is not a second request. */
    await page.keyboard.type('012340')
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    expect(new URL(page.url()).search).toBe('?tab=open')
    expect(calls).toEqual([{ send: { email: EMAIL } }, { verify: { email: EMAIL, code: '012340' } }])
    expect(problems).toEqual([])
  })

  test('an app on an iPhone: the room for a late status bar gives way to the bar, and nothing on the page moves', async () => {
    const { page } = await open('/auth/signin', { viewport: { width: 428, height: 926 } })
    await page.addStyleTag({
      content: '@media (min-height: 925px) { :root { --status-room: 47px } body { padding-top: 47px } }',
    })
    /* On the screen of the phone: the bar is above the window. */
    const places = () =>
      page.evaluate(() => [
        ...[...document.querySelectorAll('.glow, input, h1')].map(
          (element) => element.getBoundingClientRect().top + 926 - innerHeight,
        ),
        document.scrollingElement!.scrollHeight - innerHeight,
      ])
    const before = await places()
    expect(before.length).toBeGreaterThan(2)
    await page.setViewportSize({ width: 428, height: 879 })
    const after = await places()
    for (const [index, place] of after.entries()) expect(place).toBeCloseTo(before[index]!, 0)
  })

  test('пока человек ищет письмо, едет код страницы, на которую он вернётся', async () => {
    const { page } = await open('/auth/signin?redirect=/orders?tab=open')
    const chunk = await chunkWith('Заказы')
    const isLoaded = (file: string): boolean =>
      performance.getEntriesByType('resource').some((entry) => entry.name.endsWith(file))
    expect(await page.evaluate(isLoaded, chunk)).toBe(false)
    await toCode(page)
    await page.waitForFunction(isLoaded, chunk)
    expect(await cells(page).count()).toBe(6)
  })

  test.each(['user@example', 'user@example.com,', 'user@example..com', '<user@example.com>'])(
    'негодный адрес %s назван под полем, запроса нет',
    async (address) => {
      const { page, calls } = await open()
      await page.keyboard.type(address)
      await page.keyboard.press('Enter')
      await alert(page).getByText('Проверьте адрес: в нём ошибка').waitFor()
      expect(await redFields(page)).toBe(1)
      expect(calls).toEqual([])
    },
  )

  test('код не отправился: поле адреса краснеет, только когда дело в самом адресе', async () => {
    const { page, answers } = await open()
    await page.keyboard.type(EMAIL)
    answers.send = 'cut'
    await page.keyboard.press('Enter')
    await alert(page).getByText('Нет связи').waitFor()
    expect(await redFields(page)).toBe(0)
    answers.send = { status: 400, body: { code: 'INVALID_EMAIL', message: 'Invalid email' } }
    await page.keyboard.press('Enter')
    await alert(page).getByText('Проверьте адрес: в нём ошибка').waitFor()
    expect(await redFields(page)).toBe(1)
  })

  test('неверный код: слова под ячейками, ячейки пусты, курсор в первой; новая цифра снимает отказ', async () => {
    const { page, answers } = await open()
    await toCode(page)
    answers.verify = { status: 400, body: { code: 'INVALID_OTP', message: 'Invalid OTP' } }
    await page.keyboard.type('111111')
    await alert(page).getByText('Неверный код').waitFor()
    expect(await typed(page)).toBe('|||||')
    expect(await focusedCell(page)).toBe(0)
    expect(await redFields(page)).toBe(6)
    await page.keyboard.type('2')
    await alert(page).waitFor({ state: 'detached' })
  })

  test('обрыв сети: код остаётся и не краснеет, «Войти» отправляет его снова', async () => {
    const { page, calls, answers } = await open()
    await toCode(page)
    answers.verify = 'cut'
    await page.keyboard.type('123456')
    await alert(page).waitFor()
    expect(await typed(page)).toBe('1|2|3|4|5|6')
    expect(await redFields(page)).toBe(0)
    answers.verify = {}
    await page.getByRole('button', { name: 'Войти' }).click()
    await page.getByRole('heading', { name: 'Главная' }).waitFor()
    expect(calls.slice(1)).toEqual(
      ['123456', '123456'].map((code) => ({
        verify: { email: EMAIL, code },
      })),
    )
  })

  test('предел писем: срок ожидания — в часах, а не в секундах', async () => {
    const { page, answers } = await open('/auth/signin')
    await page.clock.install()
    await toCode(page)
    expect(await page.getByRole('button', { name: /Ещё раз через \d+ с/u }).isDisabled()).toBe(true)
    await page.clock.runFor(61_000)
    answers.send = { status: 429, body: { message: 'Слишком много кодов' }, headers: { 'retry-after': '7000' } }
    await page.getByRole('button', { name: 'Отправить ещё раз' }).click()
    await alert(page).getByText('Слишком много кодов').waitFor()
    expect(await redFields(page)).toBe(0)
    expect(await page.getByRole('button', { name: 'Ещё раз через 2 ч' }).isDisabled()).toBe(true)
  })

  test('предел писем на шаге адреса: срок назван и там, вслух — только причина', async () => {
    const { page, calls, answers } = await open()
    await page.clock.install()
    await page.keyboard.type(EMAIL)
    answers.send = { status: 429, body: { message: 'Слишком много кодов' }, headers: { 'retry-after': '90' } }
    await page.keyboard.press('Enter')
    await page.getByText('Ещё раз через 2 мин').waitFor()
    expect((await alert(page).textContent())?.trim()).toBe('Слишком много кодов')
    /* Until the deadline the server will answer the same: there is no second request. */
    await page.keyboard.press('Enter')
    await page.clock.runFor(91_000)
    await page.getByText('Ещё раз через').waitFor({ state: 'detached' })
    expect(calls).toHaveLength(1)
    answers.send = {}
    await page.keyboard.press('Enter')
    await cells(page).first().waitFor()
    /* The code is sent and its own pause is running, but there was no refusal: the address step says nothing about it. */
    await page.getByRole('button', { name: 'Другой email' }).click()
    await page.getByLabel('Электронная почта').waitFor()
    expect(await page.getByText('Ещё раз через').count()).toBe(0)
  })

  test('«Другой email» возвращает к адресу, и поле в фокусе', async () => {
    const { page } = await open()
    await toCode(page)
    await page.getByRole('button', { name: 'Другой email' }).click()
    const field = page.getByLabel('Электронная почта')
    await field.waitFor()
    expect(await field.inputValue()).toBe(EMAIL)
    await page.waitForFunction(() => document.activeElement?.getAttribute('type') === 'email')
  })

  /** Holds the `/api/send` response until released. */
  async function holdSend(page: Page, status = 200): Promise<() => void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    await page.route('**/api/send', async (route) => {
      await promise
      await route.fulfill({ status, json: status === 200 ? {} : { message: 'Сбой' } })
    })
    return resolve
  }
  const getCode = (page: Page) => page.getByRole('button', { name: 'Получить код' })

  test('курсор в ячейке ставит само нажатие, а не ответ сервера: иначе почта код не предложит', async () => {
    const { page, calls } = await open()
    const release = await holdSend(page)
    await page.keyboard.type(EMAIL)
    /* A task after `submit` is no longer part of the click. */
    await page.evaluate(() => {
      const order: string[] = []
      Reflect.set(window, 'order', order)
      addEventListener('submit', () => setTimeout(() => order.push('нажатие кончилось')), { capture: true })
      addEventListener('focusin', ({ target }) => {
        if (target instanceof HTMLInputElement && target.autocomplete === 'one-time-code') order.push('курсор в ячейке')
      })
    })
    await getCode(page).click()
    await page.waitForFunction(() => (Reflect.get(window, 'order') as string[]).length === 2)
    expect(await page.evaluate(() => Reflect.get(window, 'order'))).toEqual(['курсор в ячейке', 'нажатие кончилось'])
    expect(await page.getByLabel('Электронная почта').isVisible()).toBe(true)
    /* Filled in before the email was sent: the code will be verified when its turn comes. */
    await page.keyboard.type('123456')
    expect(calls).toEqual([])
    release()
    await page.getByRole('heading', { name: 'Главная' }).waitFor()
    expect(calls).toEqual([{ verify: { email: EMAIL, code: '123456' } }])
  })

  test.each([
    ['в адрес', (page: Page) => page.getByLabel('Электронная почта').click()],
    ['в пустое место', (page: Page) => page.mouse.click(5, 300)],
  ])('щелчок %s, пока письмо уходит, курсор у ячеек не отнимает', async (_name, click) => {
    const { page, calls } = await open()
    const release = await holdSend(page)
    await page.keyboard.type(EMAIL)
    await getCode(page).click()
    await focused(page, cells(page).first())
    await click(page)
    expect(await focusedCell(page)).toBe(-1)
    release()
    await focused(page, cells(page).first())
    await page.keyboard.type('123456')
    await page.getByRole('heading', { name: 'Главная' }).waitFor()
    expect(calls).toEqual([{ verify: { email: EMAIL, code: '123456' } }])
  })

  test('код не ушёл — курсор снова в адресе, ячеек нет', async () => {
    const { page } = await open()
    const release = await holdSend(page, 500)
    await page.keyboard.type(EMAIL)
    await getCode(page).click()
    await focused(page, cells(page).first())
    release()
    await alert(page).waitFor()
    await focused(page, page.getByLabel('Электронная почта'))
    expect([await cells(page).count(), await alert(page).count()]).toEqual([0, 1])
  })

  test('щелчок в пустое место и «Отправить ещё раз» возвращают курсор в ячейку, выделение текста — нет', async () => {
    const { page } = await open()
    await page.clock.install()
    await toCode(page)
    await page.keyboard.type('12')
    await page.mouse.click(5, 300)
    expect(await focusedCell(page)).toBe(2)
    await page.getByText(`Код отправлен на ${EMAIL}`).dblclick()
    expect(await focusedCell(page)).toBe(-1)
    await page.mouse.click(5, 300)
    await page.clock.runFor(61_000)
    await page.getByRole('button', { name: 'Отправить ещё раз' }).click()
    expect(await focusedCell(page)).toBe(2)
  })

  test('менеджеру паролей: адрес — это логин, и на шаге кода он тоже есть', async () => {
    const { page } = await open()
    const field = page.getByLabel('Электронная почта')
    expect(await field.getAttribute('autocomplete')).toBe('username')
    expect(await field.getAttribute('name')).toBe('email')
    await toCode(page)
    /* Without a login in the form the password manager would take the first cell for it. It ignores one hidden via `display`. */
    const login = page.locator('form input[autocomplete="username"]')
    expect(await login.inputValue()).toBe(EMAIL)
    expect(await login.evaluate((input: HTMLInputElement) => [input.tabIndex, input.offsetWidth > 0])).toEqual([
      -1,
      true,
    ])
    expect(await page.getByRole('textbox').count()).toBe(6)
  })

  test('адрес вошедшего подставлен в следующий раз; до входа и чужой записи — нет', async () => {
    const { page } = await open()
    await toCode(page)
    const field = page.getByLabel('Электронная почта')
    await page.getByRole('button', { name: 'Другой email' }).click()
    await page.reload()
    await focused(page, field)
    expect(await field.inputValue()).toBe('')

    await toCode(page)
    await page.keyboard.type('123456')
    await page.getByRole('heading', { name: 'Главная' }).waitFor()
    await page.goto(`${origin}/auth/signin`)
    await focused(page, field)
    expect(await field.inputValue()).toBe(EMAIL)
    /* Another person types over it, while for the owner of the address one Enter is enough. */
    await page.keyboard.type('b')
    expect(await field.inputValue()).toBe('b')
    await page.reload()
    await focused(page, field)
    await page.keyboard.press('Enter')
    await focused(page, cells(page).first())
    /* The cell gets focus before the response, and on the response the form remembers the sent code. */
    await page.getByText(`Код отправлен на ${EMAIL}`).waitFor()

    await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) localStorage.setItem(key, 'не адрес')
    })
    await page.goto(`${origin}/auth/signin`)
    await focused(page, field)
    expect(await field.inputValue()).toBe('')
  })

  test('вкладку выгрузили, пока человек в почте: форма ждёт код, а после входа — снова адрес', async () => {
    const { page, calls } = await open()
    await page.clock.install()
    await toCode(page)
    await page.clock.runFor(9 * 60_000)
    await page.reload()
    await page.getByText(`Код отправлен на ${EMAIL}`).waitFor()
    await focused(page, cells(page).first())
    await page.keyboard.type('123456')
    await page.getByRole('heading', { name: 'Главная' }).waitFor()
    expect(calls).toEqual([{ send: { email: EMAIL } }, { verify: { email: EMAIL, code: '123456' } }])

    await page.goto(`${origin}/auth/signin`)
    await focused(page, page.getByLabel('Электронная почта'))
    expect(await cells(page).count()).toBe(0)
  })

  test('код старше десяти минут форма не ждёт', async () => {
    const { page } = await open()
    await page.clock.install()
    await toCode(page)
    await page.clock.runFor(10 * 60_000)
    await page.reload()
    await focused(page, page.getByLabel('Электронная почта'))
    expect(await cells(page).count()).toBe(0)
  })

  test('хранилище закрыто — вход работает, адрес не запомнен', async () => {
    context = await browser.newContext()
    await context.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('закрыто', 'SecurityError')
        },
      })
    })
    const page = await context.newPage()
    await page.route('**/api/*', (route) => route.fulfill({ json: {} }))
    await page.goto(`${origin}/auth/signin`)
    await focused(page, page.getByLabel('Электронная почта'))
    await toCode(page)
    await page.keyboard.type('123456')
    await page.getByRole('heading', { name: 'Главная' }).waitFor()
  })

  test('вошёл в соседней вкладке — форма уходит; со своим `leave` — нет', async () => {
    const { page } = await open('/auth/signin?redirect=/orders')
    await page.evaluate('signedIn()')
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    await context.close()

    const { page: own } = await open('/auth/signin?own=1')
    await own.evaluate('signedIn()')
    await toCode(own)
    await own.keyboard.type('123456')
    await own.waitForFunction(() => document.title === 'ушли сами')
    expect(new URL(own.url()).pathname).toBe('/auth/signin')
  })

  test('своё у проекта: логотип, фон, подвал, плашка и слова', async () => {
    const { page, answers, problems } = await open('/auth/signin?own=1')
    for (const part of ['backdrop', 'logo']) {
      expect(await page.getByTestId(part).count()).toBe(1)
    }
    expect(await page.locator('h1').count()).toBe(0)
    expect(await page.getByRole('status').textContent()).toContain('Сессия закончилась')
    expect(await page.getByText('Код придёт в чат').isVisible()).toBe(true)
    expect(await page.getByText('Подвал').isVisible()).toBe(true)
    expect(await page.getByLabel('Электронная почта').getAttribute('placeholder')).toBe('you@company.com')
    await toCode(page)
    expect(await page.getByText(`Код для ${EMAIL} — в чате`).isVisible()).toBe(true)
    expect(await page.getByText('Спам').count()).toBe(0)
    answers.verify = { status: 400, body: { code: 'INVALID_OTP' } }
    await page.keyboard.type('111111')
    await alert(page).getByText('Свои слова').waitFor()
    expect(problems).toEqual([])
  })

  test('узкий телефон: ничего не шире экрана, ячейки квадратные и во всю ширину формы', async () => {
    const { page } = await open('/auth/signin?bare=1', PHONE)
    /* The keyboard would cover half of a page nobody has touched yet. WebKit here has no coarse pointer. */
    if (name === 'chromium') {
      await page.waitForTimeout(300)
      expect(await page.locator(':focus').count()).toBe(0)
    }
    await page.getByLabel('Электронная почта').click()
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    const title = (await page.locator('h1').boundingBox())!
    expect(title.x).toBeGreaterThanOrEqual(0)
    expect(title.x + title.width).toBeLessThanOrEqual(320)
    expect(title.height).toBeGreaterThan(20)
    await toCode(page)
    expect(await overflow()).toBe(0)
    const boxes = await Promise.all(Array.from({ length: 6 }, (_, index) => cells(page).nth(index).boundingBox()))
    for (const box of boxes) expect(Math.abs(box!.width - box!.height)).toBeLessThan(1)
    expect(boxes[5]!.x + boxes[5]!.width - boxes[0]!.x).toBeCloseTo(288, 0)
  })

  test('стили приехали без настройки проекта, а входа для разработки в проде нет', async () => {
    const { page } = await open('/auth/signin', { colorScheme: 'dark' })
    const style = await page.locator('h1').evaluate((element) => {
      const { color, backgroundImage, fontSize } = getComputedStyle(element)
      return { color, backgroundImage, fontSize }
    })
    expect(style.color).toBe('rgba(0, 0, 0, 0)')
    expect(style.backgroundImage).toContain('linear-gradient')
    expect(Number.parseFloat(style.fontSize)).toBeGreaterThan(60)
    expect(await page.getByText('dev@example.com').count()).toBe(0)
  })

  test('the light goes over the name without drawing it anew, stands for whoever asked for no motion, and is not read twice', async () => {
    /* What the endless animations of the page change. */
    const moved = (page: Page): Promise<string[]> =>
      page.evaluate(() =>
        document.getAnimations().flatMap(({ effect }) => {
          if (!(effect instanceof KeyframeEffect) || effect.getComputedTiming().endTime !== Infinity) return []
          const own = new Set(['offset', 'computedOffset', 'easing', 'composite'])
          return [...new Set(effect.getKeyframes().flatMap((frame) => Object.keys(frame)))].filter(
            (key) => !own.has(key),
          )
        }),
      )
    const { page } = await open('/auth/signin')
    await page.locator('h1 [data-title]').waitFor({ state: 'attached' })
    expect(await moved(page)).toEqual(['transform', 'transform'])
    expect(await page.getByRole('heading', { name: 'my-app.example', exact: true }).count()).toBe(1)
    expect((await page.locator('h1').textContent())?.trim()).toBe('my-app.example')
    expect(await (await fetch(`${origin}/auth/signin`)).text()).not.toContain('data-title')
    const { page: still } = await open('/auth/signin', { reducedMotion: 'reduce' })
    expect(await moved(still)).toEqual([])
  })
})
