import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* A phone in a production build of a project that configured nothing for it. A headless engine has no
   on-screen keyboard or safe areas: the `visualViewport` and `--safe-*` numbers here are fake ones, taken
   from iOS 27.3. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/ui'),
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

interface Area {
  top: number
  height: number
}

const PHONE = { width: 390, height: 844 }
const KEYBOARD: Area = { top: 210, height: 508 }
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'

test('в разметке одна строка viewport, и страница идёт под вырез', async () => {
  const html = await (await fetch(origin)).text()
  expect(html.match(/<meta name="viewport"[^>]*>/gu)).toEqual([
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  ])
})

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.context().close())

  async function open(
    path: string,
    options: BrowserContextOptions = {},
    isInstalled: boolean | 'no manifest' = false,
    prepare?: () => Promise<void>,
  ): Promise<void> {
    const context = await browser.newContext({ viewport: PHONE, hasTouch: true, reducedMotion: 'reduce', ...options })
    page = await context.newPage()
    await page.addInitScript(
      ({ installed, size }) => {
        /* A change of the window's size changes these too, and a phone has five fingers. */
        if (size) for (const [side, px] of Object.entries(size)) Object.defineProperty(screen, side, { value: px })
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 })
        /* As in a browser, its numbers are the prototype's. */
        const numbers = { width: innerWidth, height: innerHeight, offsetTop: 0, scale: 1 }
        class Fake extends EventTarget {
          numbers = numbers
          offsetLeft = 0
          get width() {
            return numbers.width
          }
          get height() {
            return numbers.height
          }
          get offsetTop() {
            return numbers.offsetTop
          }
          get scale() {
            return numbers.scale
          }
          get pageTop() {
            return scrollY + numbers.offsetTop
          }
        }
        const viewport = new Fake()
        Object.defineProperty(globalThis, 'visualViewport', { value: viewport, configurable: true })
        const real = globalThis.matchMedia.bind(globalThis)
        globalThis.matchMedia = (query) =>
          real(installed === true && query === '(display-mode: standalone)' ? 'all' : query)
        if (installed === 'no manifest') Object.defineProperty(navigator, 'standalone', { value: true })
      },
      { installed: isInstalled, size: options.screen },
    )
    await prepare?.()
    await page.goto(origin + path)
  }

  /* `null`: the keyboard is closed. */
  const keyboard = (area: Area | null): Promise<void> =>
    page.evaluate((next) => {
      Object.assign(Reflect.get(visualViewport!, 'numbers'), {
        width: innerWidth,
        offsetTop: next?.top ?? 0,
        height: next?.height ?? innerHeight,
      })
      visualViewport!.dispatchEvent(new Event('resize'))
    }, area)

  /* Safe areas of an iPhone in landscape. */
  const safeAreas = () =>
    page.addStyleTag({ content: ':root { --safe-left: 62px; --safe-right: 62px; --safe-bottom: 21px }' })

  async function edges(target: Locator) {
    const box = await target.boundingBox()
    if (!box) throw new Error('элемента нет на экране')
    return { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width }
  }
  async function until(check: () => Promise<boolean>, seen: () => Promise<unknown>): Promise<void> {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (await check()) return
      await page.waitForTimeout(50)
    }
    throw new Error(`не дождались: ${JSON.stringify(await seen())}`)
  }
  const inside = (target: Locator, { top, height }: Area) =>
    until(
      async () => {
        const seen = await edges(target)
        return seen.top >= top - 0.5 && seen.bottom <= top + height + 0.5
      },
      () => edges(target),
    )
  /* Under load the engine collapses two rotations in a row into one size: the page will not see a rotation. */
  const turned = () => page.waitForFunction(() => sessionStorage.getItem('nuxt-stack:screen-turned') !== null)
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const header = () => page.getByTestId('header')
  const press = (name: string) => page.getByRole('button', { name, exact: true }).click()

  test('каркас: шапка у края видимой части, поле внизу — над клавиатурой; закрыли — всё на месте', async () => {
    await open('/shell')
    await field('сообщение').click()
    await keyboard(KEYBOARD)
    await inside(field('сообщение'), KEYBOARD)
    await until(
      async () => (await edges(header())).top === KEYBOARD.top,
      () => edges(header()),
    )

    /* The keyboard is closed but the phone kept the old offset: with no focused field it does not count. */
    await field('сообщение').blur()
    await until(
      async () => (await edges(header())).top === 0,
      () => edges(header()),
    )
    await inside(field('сообщение'), { top: 0, height: PHONE.height })
    expect((await edges(field('сообщение'))).bottom).toBeGreaterThan(KEYBOARD.top + KEYBOARD.height)
  })

  test('iPad: боковое меню тоже кончается над клавиатурой', async () => {
    const area = { top: 403, height: 963 }
    await open('/shell', { viewport: { width: 1024, height: 1366 } })
    await field('сообщение').click()
    await keyboard(area)
    await inside(field('сообщение'), area)
    await inside(page.getByText('низ меню'), area)
  })

  test.each([
    ['Окно', 'в окне'],
    ['Во весь экран', 'во весь экран'],
    ['Сбоку', 'сбоку'],
  ])('%s: целиком в видимой части', async (button, name) => {
    await open('/shell')
    await press(button)
    await field(name).click()
    await keyboard(KEYBOARD)
    await inside(page.getByRole('dialog'), KEYBOARD)
  })

  /* iOS usually shifts the page all the way down, and whatever is pinned to the bottom ends up above the keys
     by itself. But not always: on an iPad with a window open there is no shift. */
  test.each([
    ['страница сдвинута до низа', { top: 336, height: 508 }],
    ['страница на месте', { top: 0, height: 508 }],
    ['сдвинута частью', KEYBOARD],
  ])('уведомление над клавиатурой: %s', async (_name, area) => {
    await open('/shell')
    await press('Уведомить')
    const toast = page.locator('[data-slot="base"], li').filter({ hasText: 'Уведомление' }).last()
    await toast.waitFor()
    /* Not by clicking: the toast lies on top of the field. */
    await field('сообщение').focus()
    await keyboard(area)
    await inside(toast, area)
    await until(
      async () => Math.abs((await edges(toast)).bottom - (area.top + area.height - 16)) < 1,
      () => edges(toast),
    )
  })

  test.each([KEYBOARD, { top: 0, height: 508 }])('шторка снизу стоит над клавиатурой: %o', async (area) => {
    await open('/shell')
    await press('Шторка')
    const drawer = page.getByRole('dialog')
    await drawer.waitFor()
    await page.waitForTimeout(700)
    await field('в шторке').focus()
    await keyboard(area)
    await inside(drawer, area)
    expect((await edges(drawer)).bottom).toBeCloseTo(area.top + area.height, 0)
  })

  test('лёжа во вкладке остаётся полоска ниже шапки: каркас стоит как был, к полю страницу двигает телефон', async () => {
    await open('/shell', { viewport: { width: 874, height: 330 } })
    const { top, bottom } = await edges(field('сообщение'))
    await field('сообщение').focus()
    await keyboard({ top: 280, height: 44 })
    await page.waitForTimeout(600)
    expect(await edges(field('сообщение'))).toMatchObject({ top, bottom })
  })

  test('системные зоны: от них отступают каркас, окна, уведомление и страница без каркаса', async () => {
    const lying = { width: 844, height: 390 }
    const safe = { left: 62, right: 844 - 62, bottom: 390 - 21 }
    const seen = async (target: Locator) => {
      const { left, right, bottom } = await edges(target)
      return { left: left >= safe.left, right: right <= safe.right, bottom: bottom <= safe.bottom }
    }
    const clear = { left: true, right: true, bottom: true }

    await open('/shell', { viewport: lying })
    await safeAreas()
    expect(await seen(field('сообщение'))).toEqual(clear)
    expect((await edges(header())).left).toBe(safe.left)

    await press('Уведомить')
    await page.getByText('Уведомление', { exact: true }).waitFor()
    await page.waitForTimeout(400)
    /* A finger that misses the small cross by eight pixels to any side closes the notice all the same. */
    const hits = await page
      .locator('[data-slot="close"]')
      .last()
      .evaluate((element) => {
        const { left, right, top, bottom } = element.getBoundingClientRect()
        const [center, middle] = [(left + right) / 2, (top + bottom) / 2]
        return [left - 8, center, right + 8].flatMap((x) =>
          [top - 8, middle, bottom + 8].map((y) => element.contains(document.elementFromPoint(x, y))),
        )
      })
    expect(hits).toEqual(Array.from({ length: 9 }, () => true))
    expect(await seen(page.locator('[data-slot="base"], li').filter({ hasText: 'Уведомление' }).last())).toEqual(clear)

    for (const button of ['Во весь экран', 'Сбоку']) {
      await press(button)
      const done = page.getByRole('dialog').getByRole('button', { name: 'Готово' })
      await done.waitFor()
      expect(await seen(done), button).toMatchObject({ right: true, bottom: true })
      const cross = page.getByRole('dialog').locator('[data-slot="close"]')
      expect((await edges(cross)).right, button).toBe(safe.right - 16)
      expect(await seen(page.getByRole('dialog').getByRole('textbox')), button).toEqual(clear)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    }

    await page.goto(origin)
    await safeAreas()
    expect((await edges(page.getByRole('button', { name: 'короткая' }))).left).toBeGreaterThanOrEqual(safe.left)
  })

  test('iPhone, значок на экране «Домой»: повернули туда и обратно — поле всё равно над клавиатурой', async () => {
    await open(
      '/shell',
      { viewport: { width: 402, height: 812 }, screen: { width: 402, height: 874 }, userAgent: IPHONE },
      true,
    )
    await field('сообщение').click()
    await keyboard({ top: 369, height: 443 })
    await inside(field('сообщение'), { top: 369, height: 443 })
    await field('сообщение').blur()
    await keyboard(null)

    await page.setViewportSize({ width: 874, height: 402 })
    await turned()
    await page.setViewportSize({ width: 402, height: 812 })
    await field('сообщение').click()
    /* The phone reports only the bar above the keys as covered. */
    await keyboard({ top: 68, height: 744 })
    await inside(field('сообщение'), { top: 68, height: 443 })
  })

  test('a turned app: a popover opens above the keys the phone does not tell of, and the number is its own again afterwards', async () => {
    const upright = { width: 402, height: 812 }
    await open('/field-popover', { viewport: upright, screen: { width: 402, height: 874 }, userAgent: IPHONE }, true)
    const heightTold = () => page.evaluate(() => visualViewport!.height)
    await press('Добавить')
    await field('название').waitFor()
    await keyboard({ top: 0, height: 443 })
    await inside(page.getByRole('dialog'), { top: 0, height: 443 })
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await keyboard(null)

    await page.setViewportSize({ width: 874, height: 402 })
    await turned()
    await page.setViewportSize(upright)
    await keyboard(null)
    await press('Добавить')
    await field('название').waitFor()
    await keyboard({ top: 0, height: 744 })
    await inside(page.getByRole('dialog'), { top: 0, height: 443 })
    expect(await heightTold()).toBe(443)

    await page.keyboard.press('Escape')
    await keyboard(null)
    await until(async () => (await heightTold()) === upright.height, heightTold)
  })

  /* The numbers of an iPad Pro 13" and the order of its events, iPadOS 27.3. */
  describe('an app on an iPad turned while typing takes the keys off twice', () => {
    const IPAD =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Safari/605.1.15'
    const UPRIGHT = { width: 1032, height: 1344 }
    const sideways = { top: 0, height: 502 }
    const overKeys = async () => (await edges(field('сообщение'))).bottom
    const sure = async (height: number) => {
      await page.waitForTimeout(600)
      expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--view-h'))).toBe(`${height}px`)
      expect(await page.evaluate(() => visualViewport!.height)).toBe(height)
      expect(await overKeys()).toBeGreaterThan(height - 60)
      expect(await overKeys()).toBeLessThanOrEqual(height)
    }
    async function turnTyping(isInstalled = true): Promise<void> {
      await open('/shell', { viewport: UPRIGHT, userAgent: IPAD }, isInstalled)
      await field('сообщение').click()
      await keyboard({ top: 0, height: 941 })
      await page.setViewportSize({ width: 1376, height: 1000 })
      await keyboard(sideways)
      await page.evaluate(() => dispatchEvent(new Event('orientationchange')))
    }

    test('the height said first holds, for popovers too, until the keyboard is opened anew', async () => {
      await turnTyping()
      await keyboard({ top: 0, height: 268.375 })
      await sure(502)
      await keyboard({ top: 0, height: 268.375 })
      await sure(502)

      await page.evaluate(() => (document.activeElement as HTMLElement).blur())
      await keyboard(null)
      await field('сообщение').click()
      await keyboard({ top: 0, height: 480 })
      await sure(480)
    })

    test('turned back at once, and with the keyboard on its way at the first turn', async () => {
      await turnTyping()
      await keyboard({ top: 0, height: 268.375 })
      await page.setViewportSize(UPRIGHT)
      await keyboard({ top: 0, height: 1285 })
      await keyboard({ top: 0, height: 941 })
      await page.evaluate(() => dispatchEvent(new Event('orientationchange')))
      await keyboard({ top: 0, height: 515.3125 })
      await sure(941)
    })

    test('higher keys later on, and a turn before which the keyboard was closed: the number is believed', async () => {
      await turnTyping()
      await page.waitForTimeout(1100)
      await keyboard({ top: 0, height: 440 })
      await sure(440)

      await open('/shell', { viewport: UPRIGHT, userAgent: IPAD }, true)
      await page.evaluate(() => dispatchEvent(new Event('orientationchange')))
      await field('сообщение').click()
      await keyboard({ top: 0, height: 941 })
      await sure(941)
    })
  })

  test("a window of the project's own content scrolls while something is typed, the field in view and the button within reach", async () => {
    await open('/own-window')
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    expect(await dialog.evaluate((element) => getComputedStyle(element).overflowY)).toBe('hidden')
    await field('последнее').evaluate((element) => element.focus({ preventScroll: true }))
    await keyboard({ top: 0, height: 400 })
    await inside(field('последнее'), { top: 0, height: 400 })
    /* At once, or the phone moves the whole page after it. */
    await dialog.evaluate((element) => (element.scrollTop = 0))
    await keyboard({ top: 0, height: 380 })
    expect((await edges(field('последнее'))).bottom).toBeLessThanOrEqual(380)
    await dialog.hover()
    await page.mouse.wheel(0, 2_000)
    await inside(page.getByRole('button', { name: 'Создать роль' }), { top: 0, height: 400 })
  })

  describe('a small phone turned while typing: 90 px are left', () => {
    const LYING = { width: 667, height: 320 }
    const SEEN = { top: 0, height: 90 }
    const scrolled = () => page.evaluate(() => scrollY)

    test('the field comes into the visible part once, and what the person scrolls after that is theirs', async () => {
      await open('/bare', { viewport: { width: 375, height: 640 }, userAgent: IPHONE })
      await field('код').click()
      await keyboard({ top: 0, height: 380 })
      await page.setViewportSize(LYING)
      await page.addStyleTag({ content: 'main { padding-bottom: 300px !important }' })
      await keyboard(SEEN)
      await inside(field('код'), SEEN)

      await page.evaluate(() => scrollTo(0, 0))
      await keyboard(SEEN)
      await page.waitForTimeout(600)
      expect(await scrolled()).toBe(0)
    })

    test('less than a field is left: its beginning is put at the top', async () => {
      await open('/bare', { viewport: LYING, userAgent: IPHONE })
      await page.addStyleTag({ content: 'main { padding-bottom: 300px !important }' })
      await field('код').click()
      await keyboard({ top: 0, height: 9 })
      await until(
        async () => Math.abs((await edges(field('код'))).top - 8) <= 1,
        () => edges(field('код')),
      )
    })

    test('a page that scrolls itself stays where the phone has put it', async () => {
      await open('/bare', { viewport: { width: 375, height: 300 }, userAgent: IPHONE })
      await page.addStyleTag({ content: 'main { padding: 320px 0 600px !important }' })
      await page.evaluate(() => scrollTo(0, 0))
      await field('код').evaluate((element) => element.focus({ preventScroll: true }))
      /* Shifted by more than the window is high: seen, and below the window as the page counts it. */
      await keyboard({ top: 250, height: 250 })
      await inside(field('код'), { top: 250, height: 250 })
      await page.waitForTimeout(600)
      expect(await scrolled()).toBe(0)
    })

    test('for a field in the shell the page is not moved, be it some pixels under the edge', async () => {
      await open('/shell', { viewport: { width: 375, height: 640 }, userAgent: IPHONE })
      await field('сообщение').click()
      await page.evaluate(() => {
        Reflect.set(globalThis, 'moves', 0)
        globalThis.scrollBy = () => Reflect.set(globalThis, 'moves', Reflect.get(globalThis, 'moves') + 1)
      })
      await field('сообщение').evaluate((element) => (element.style.transform = 'translateY(40px)'))
      await keyboard({ top: 0, height: 316 })
      await page.waitForTimeout(600)
      expect((await edges(field('сообщение'))).bottom).toBeGreaterThan(317)
      expect(await page.evaluate(() => Reflect.get(globalThis, 'moves'))).toBe(0)
    })

    test('an iPad is left alone: it tells of less than is seen and scrolls by itself', async () => {
      await open('/bare', { viewport: { width: 1376, height: 1000 } })
      await page.addStyleTag({ content: 'main { padding-bottom: 900px !important }' })
      await field('код').click()
      const before = await scrolled()
      await keyboard({ top: 0, height: 100 })
      await page.waitForTimeout(600)
      expect(await scrolled()).toBe(before)
    })

    test('nothing moves when the field is seen', async () => {
      await open('/bare', { viewport: LYING, userAgent: IPHONE })
      await page.addStyleTag({ content: 'main { padding-bottom: 300px !important }' })
      await field('почта').click()
      const { top } = await edges(field('почта'))
      await page.evaluate((by) => scrollBy(0, by), top - 20)
      const before = await scrolled()
      await keyboard(SEEN)
      await page.waitForTimeout(600)
      expect(await scrolled()).toBe(before)
    })
  })

  describe('iPhone лёжа после поворота: видно 162 px, а телефон говорит о 334', () => {
    const SAID = { top: 68, height: 334 }
    const SEEN = { top: 68, height: 162 }
    beforeEach(async () => {
      await open(
        '/bare',
        { viewport: { width: 402, height: 812 }, screen: { width: 402, height: 874 }, userAgent: IPHONE },
        true,
      )
      await field('почта').waitFor()
      await page.setViewportSize({ width: 874, height: 402 })
      await turned()
    })

    test('страница без каркаса прокручивается к полю и потом возвращается', async () => {
      await field('почта').click()
      await keyboard(SAID)
      await inside(field('почта'), SEEN)
      await field('код').focus()
      await inside(field('код'), SEEN)

      await page.waitForTimeout(600)
      /* The user scrolls the page without leaving the field: we do not pull it back. */
      await page.evaluate(() => scrollTo(0, 0))
      await keyboard(SAID)
      await page.waitForTimeout(600)
      expect(await page.evaluate(() => scrollY)).toBe(0)

      /* The phone came to its senses: it moves the page itself, and our extra margin is not needed. */
      await field('почта').focus()
      await until(
        () => page.evaluate(() => document.body.style.paddingBottom !== ''),
        () => page.evaluate(() => document.body.style.paddingBottom),
      )
      await keyboard({ top: 0, height: SEEN.height })
      await until(
        () => page.evaluate(() => document.body.style.paddingBottom === ''),
        () => page.evaluate(() => document.body.style.paddingBottom),
      )

      await keyboard(SAID)
      await field('код').focus()
      await inside(field('код'), SEEN)
      await field('код').blur()
      await keyboard(null)
      await until(
        () => page.evaluate(() => document.body.style.paddingBottom === '' && scrollY === 0),
        () => page.evaluate(() => [document.body.style.paddingBottom, scrollY]),
      )
    })

    test('окну достаётся почти вся видимая часть', async () => {
      await page.goto(`${origin}/shell`)
      await press('Окно')
      await field('в окне').click()
      await keyboard(SAID)
      await inside(page.getByRole('dialog'), SEEN)
      const { top, bottom } = await edges(page.getByRole('dialog'))
      expect(bottom - top).toBeGreaterThan(SEEN.height - 20)
    })
  })

  describe('a phone on its side', () => {
    const LYING = { width: 844, height: 390 }
    const SEEN = { top: 0, height: 162 }
    const dialog = () => page.getByRole('dialog')
    const heightOf = async (target: Locator) => {
      const { top, bottom } = await edges(target)
      return bottom - top
    }
    async function openWindow(name: string): Promise<void> {
      await press(name)
      await dialog().waitFor()
    }
    const style = (target: Locator, name: string) =>
      target.evaluate((element, property) => getComputedStyle(element).getPropertyValue(property), name)

    test('the header of the page gives its place to what is typed, and is back with the keyboard gone', async () => {
      await open('/low', { viewport: LYING })
      expect(await heightOf(header())).toBe(44)
      await field('сообщение').click()
      await keyboard(SEEN)
      expect(await header().isVisible()).toBe(false)
      await inside(field('сообщение'), SEEN)

      /* A button under the finger must not move while the keyboard is on its way out. */
      await field('сообщение').blur()
      expect(await header().isVisible()).toBe(false)
      await keyboard(null)
      expect(await header().isVisible()).toBe(true)
    })

    test('the header stays under what is typed into itself, and for the press after it', async () => {
      await open('/low', { viewport: LYING })
      await field('поиск').click()
      await keyboard(SEEN)
      expect(await header().isVisible()).toBe(true)
      await field('поиск').blur()
      expect(await header().isVisible()).toBe(true)
    })

    test('a list with a search over the page leaves the header, and with it its own place', async () => {
      await open('/low', { viewport: LYING })
      await press('Список')
      /* Not by a click: beside this fake `visualViewport` the list stands anywhere. */
      await field('в списке').focus()
      await keyboard(SEEN)
      expect(await header().isVisible()).toBe(true)
    })

    test('a card in the body of a panel is not squeezed, nor is an alert; a card with a list of its own shrinks', async () => {
      await open('/cards', { viewport: LYING })
      const cut = (id: string) =>
        page.getByTestId(id).evaluate((element) => element.scrollHeight - element.clientHeight)
      expect(await cut('card')).toBeLessThanOrEqual(0)
      expect(await cut('alert')).toBeLessThanOrEqual(0)
      await page.getByRole('button', { name: 'Создать' }).scrollIntoViewIfNeeded()
      await inside(page.getByRole('button', { name: 'Создать' }), { top: 0, height: LYING.height })
      expect(await heightOf(page.getByTestId('list'))).toBeLessThan(200)
    })

    test('a window: a low head and foot, the line under the title gone while something is typed', async () => {
      await open('/low', { viewport: LYING })
      await openWindow('Окно')
      const line = dialog().getByText('Строка под заголовком')
      const slot = (name: string) => dialog().locator(`> [data-slot=${name}]`)
      const seen = async () => [
        await style(slot('header'), 'padding-top'),
        await style(slot('body'), 'padding-top'),
        await style(slot('footer'), 'padding-bottom'),
        await style(dialog().locator('[data-slot=close]'), 'top'),
      ]
      expect(await seen()).toEqual(['6px', '12px', '6px', '6px'])
      expect(await line.isVisible()).toBe(true)
      await page.getByTestId('field').click()
      await keyboard(SEEN)
      expect(await line.isVisible()).toBe(false)
      expect(await header().isVisible()).toBe(true)
      await inside(dialog().getByRole('button', { name: 'Сохранить' }), SEEN)
      expect(await heightOf(slot('header'))).toBeLessThanOrEqual(45)

      await keyboard(null)
      expect(await line.isVisible()).toBe(true)
      /* A computer, a tablet and a phone held upright have the sizes of Nuxt UI. */
      await page.setViewportSize({ width: 1180, height: 820 })
      expect(await seen()).toEqual(['16px', '24px', '16px', '16px'])
      await page.setViewportSize(PHONE)
      expect(await seen()).toEqual(['16px', '16px', '16px', '16px'])
    })

    test('the sizes a project gave a window and a header lower than ours win', async () => {
      await open('/low', { viewport: LYING })
      await page.addStyleTag({ content: ':root { --ui-header-height: 2.25rem }' })
      expect(await heightOf(header())).toBe(36)
      await openWindow('Своё')
      const slot = (name: string) => dialog().locator(`> [data-slot=${name}]`)
      expect(await style(slot('header'), 'padding-top')).toBe('20px')
      expect(await style(slot('body'), 'padding-top')).toBe('0px')
      expect(await style(dialog().locator('[data-slot=close]'), 'top')).toBe('12px')
    })

    test.each(['Широкое', 'Во весь рост'])('%s: a window of any width keeps clear of the notch', async (name) => {
      await open('/low', { viewport: LYING })
      await safeAreas()
      await openWindow(name)
      const { left, right } = await edges(dialog())
      expect([left, right]).toEqual([62, 844 - 62])
      await page.setViewportSize({ width: 1180, height: 820 })
      await page.addStyleTag({ content: ':root { --safe-left: 0px; --safe-right: 0px }' })
      expect((await edges(dialog())).right - (await edges(dialog())).left).toBe(896)
    })

    test('the menu scrolls whole under its head, the foot at the end of it', async () => {
      await open('/low', { viewport: LYING })
      await page.getByRole('button', { name: 'Open sidebar' }).click()
      const foot = dialog().getByRole('button', { name: 'Низ меню' })
      await foot.waitFor()
      await dialog().evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))
      expect((await edges(foot)).top).toBeGreaterThan(LYING.height)
      await foot.scrollIntoViewIfNeeded()
      await inside(foot, { top: 0, height: LYING.height })
      const head = dialog().locator('> [data-slot=header]')
      expect(await edges(head)).toMatchObject({ top: 0 })
      /* What goes by under the head is not seen through it. */
      expect(await style(head, 'background-color')).toBe(await style(dialog(), 'background-color'))
      expect(await style(head, 'background-color')).not.toContain('(0, 0, 0, 0)')

      /* On a tablet the foot is always there. */
      await page.setViewportSize({ width: 744, height: 460 })
      await page.setViewportSize({ width: 744, height: 760 })
      await dialog().evaluate((element) => element.scrollTo(0, 0))
      await inside(foot, { top: 700, height: 60 })
    })

    test('a tablet on its side is not low: typing leaves the header where it is', async () => {
      const tablet = { width: 1133, height: 744 }
      const area = { top: 0, height: 330 }
      await open('/low', { viewport: tablet })
      expect(await heightOf(header())).toBe(64)
      await field('сообщение').click()
      await keyboard(area)
      await inside(field('сообщение'), area)
      expect(await heightOf(header())).toBe(64)
      await field('сообщение').blur()
      await keyboard(null)
      await openWindow('Окно')
      await page.getByTestId('field').click()
      await keyboard(area)
      expect(await dialog().getByText('Строка под заголовком').isVisible()).toBe(true)
    })
  })

  test('a computer never asks for the code of the keyboard; a touch screen does, and again at a field if it has not come', async () => {
    const assets = join(dir, '.output/public/_nuxt')
    const scripts = (await readdir(assets)).filter((name) => name.endsWith('.js'))
    const texts = await Promise.all(scripts.map((name) => Bun.file(join(assets, name)).text()))
    const chunk = scripts[texts.findIndex((text) => text.includes('nuxt-stack:keyboards'))]!
    /* Not in advance either. */
    expect(await (await fetch(origin)).text()).not.toContain(chunk)

    const asked: string[] = []
    page = await browser.newPage({ viewport: PHONE })
    page.on('request', (request) => asked.push(request.url()))
    await page.goto(`${origin}/shell`)
    await field('сообщение').click()
    await page.waitForLoadState('networkidle')
    expect(asked.filter((url) => url.endsWith(chunk))).toEqual([])
    await page.context().close()

    let isLost = true
    await open('/shell', {}, false, async () => {
      await page.route(`**/${chunk}`, (route) => (isLost ? route.abort() : route.continue()))
    })
    await header().waitFor()
    await page.waitForLoadState('networkidle')
    isLost = false
    await field('сообщение').click()
    await keyboard(KEYBOARD)
    await inside(field('сообщение'), KEYBOARD)
  })

  test('масштаб: iPhone не приближает страницу на поле, у остальных предела нет', async () => {
    const viewport = () => page.locator('meta[name="viewport"]').getAttribute('content')
    await open('/shell')
    await field('сообщение').waitFor()
    expect(await viewport()).toBe('width=device-width, initial-scale=1, viewport-fit=cover')
    await page.context().close()
    await open('/shell', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) Safari/604.1' })
    await field('сообщение').waitFor()
    await until(
      async () => (await viewport()) === 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1',
      viewport,
    )
  })

  test('длинное окно стоя кончается над полоской внизу', async () => {
    await open('/shell')
    await page.addStyleTag({ content: ':root { --safe-bottom: 34px }' })
    await press('Окно')
    await page.getByRole('dialog').waitFor()
    await inside(page.getByRole('dialog'), { top: 16, height: PHONE.height - 34 - 32 })
  })

  test('a bottom drawer keeps clear of the system areas', async () => {
    await open('/shell', { viewport: { width: 844, height: 390 } })
    await page.addStyleTag({ content: ':root { --safe-left: 62px; --safe-right: 62px; --safe-bottom: 21px }' })
    await press('Шторка')
    await page.getByRole('dialog').waitFor()
    await page.waitForTimeout(700)
    await field('в шторке').scrollIntoViewIfNeeded()
    const { bottom, left, right } = await edges(field('в шторке'))
    expect(bottom).toBeLessThanOrEqual(390 - 21)
    expect(left).toBeGreaterThanOrEqual(62)
    expect(right).toBeLessThanOrEqual(844 - 62)
  })

  test('поле внизу длинного окна не остаётся за краем, когда окно сжалось', async () => {
    await open('/shell')
    await press('Окно')
    await field('внизу окна').scrollIntoViewIfNeeded()
    await field('внизу окна').click()
    await keyboard(KEYBOARD)
    await page.waitForTimeout(600)
    const dialog = await edges(page.getByRole('dialog'))
    await inside(field('внизу окна'), { top: dialog.top, height: dialog.bottom - dialog.top })
  })

  test('полоса, по которой iOS красит строку состояния: только у значка, и щелчки не ловит', async () => {
    const strip = () => page.locator('.nuxt-stack-status-strip')
    await open('/shell')
    await header().waitFor()
    expect(await strip().count()).toBe(0)
    await page.context().close()
    await open('/shell', {}, true)
    await strip().waitFor({ state: 'attached' })
    expect(await edges(strip())).toEqual({ top: 0, bottom: 12, left: 0, right: PHONE.width })
    expect(await strip().evaluate((element) => getComputedStyle(element).pointerEvents)).toBe('none')
  })

  test('полоса лежит над страницей, но не поверх окна: на чёрном просмотре фото она была бы серой чертой', async () => {
    await open('/shell', {}, true)
    const strip = page.locator('.nuxt-stack-status-strip')
    await strip.waitFor({ state: 'attached' })
    const isSeen = async (): Promise<boolean> => {
      const shot = () => page.screenshot({ clip: { x: 0, y: 0, width: PHONE.width, height: 12 } })
      await strip.evaluate((element) => (element.style.background = 'red'))
      const painted = await shot()
      await strip.evaluate((element) => (element.style.background = 'blue'))
      return !painted.equals(await shot())
    }
    expect(await isSeen()).toBe(true)
    await press('Во весь экран')
    await page.getByRole('dialog').getByRole('button', { name: 'Готово' }).waitFor()
    await page.waitForTimeout(400)
    expect(await isSeen()).toBe(false)
  })

  describe('a Home Screen app that came back without its status bar', () => {
    const [HEALTHY, LOST] = [879, 926]
    const phone = { viewport: { width: 428, height: HEALTHY }, screen: { width: 428, height: LOST }, userAgent: IPHONE }
    const tag = () => page.locator('meta[name="viewport"]').getAttribute('content')
    const bottom = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom').trim())
    /* As the phone does: the areas are there with `viewport-fit=cover` only. */
    const areas = () => page.addStyleTag({ content: ':root { --safe-bottom: 34px }' })
    const BAR = LOST - HEALTHY
    const MEMORY = { '428x926 bar': BAR, '428x926 bottom': 34 }
    const ROOM = { top: `${BAR}px`, height: `${HEALTHY}px`, bottom: '34px' }
    const NOTHING = { top: '', height: '', bottom: '' }
    /* What a start without the bar leaves for the next one, as an earlier version may have left it. */
    const MARK = '@media (width: 428px) and (min-height: 925px) { :root { --status-room: 47px; --view-top: 47px } }'
    const mark = () => page.evaluate(() => localStorage.getItem('nuxt-stack:status-room'))
    const roomSeen = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--status-room'))
    const strip = () => page.locator('.nuxt-stack-status-strip')
    /** What the page has put into the variables itself. */
    const held = () =>
      page.evaluate(() => {
        const { style } = document.documentElement
        return {
          top: style.getPropertyValue('--view-top'),
          height: style.getPropertyValue('--view-h'),
          bottom: style.getPropertyValue('--safe-bottom'),
        }
      })
    const holds = (expected: Awaited<ReturnType<typeof held>>) =>
      until(async () => Bun.deepEquals(await held(), expected), held)
    let traces: string[]
    let starts: string[]
    beforeEach(() => {
      traces = []
      starts = []
    })

    async function start(
      options: BrowserContextOptions = phone,
      isInstalled = true,
      { path = '/shell', memory, marked }: { path?: string; memory?: object; marked?: string } = {},
    ): Promise<void> {
      await open(path, options, isInstalled, async () => {
        if (marked) await page.addInitScript((text) => localStorage.setItem('nuxt-stack:status-room', text), marked)
        if (memory)
          await page.addInitScript(
            (text) => localStorage.setItem('nuxt-stack:status-bars', text),
            JSON.stringify(memory),
          )
        page.on('request', (request) => {
          const { search } = new URL(request.url())
          if (search.startsWith('?ios-status-bar=')) (search.includes('=ok_') ? starts : traces).push(search)
        })
      })
      await page.locator('[data-testid=header], main').first().waitFor()
    }
    async function resize(width: number, height: number): Promise<void> {
      await page.setViewportSize({ width, height })
      await keyboard(null)
      await page.waitForTimeout(700)
    }

    test('the page gives up the edges and keeps clear of the bar at the bottom', async () => {
      await start()
      const style = await areas()
      await resize(428, HEALTHY - 1)
      expect(await tag()).toContain('viewport-fit=cover')

      await resize(428, LOST)
      expect(await tag()).toBe('width=device-width, initial-scale=1, maximum-scale=1')
      await page.setViewportSize({ width: 428, height: HEALTHY })
      await style.evaluate((element: HTMLStyleElement) => element.remove())
      expect(await bottom()).toBe('34px')
      await inside(field('сообщение'), { top: 0, height: HEALTHY - 34 })

      await field('сообщение').click()
      await keyboard(KEYBOARD)
      await until(async () => (await bottom()) === '0px', bottom)
      await field('сообщение').blur()
      await keyboard(null)
      await until(async () => (await bottom()) === '34px', bottom)

      await until(
        async () => traces.length > 0,
        async () => traces,
      )
      /* Once, looked at twice: what the phone does afterwards is no news. */
      await resize(428, LOST)
      await page.waitForTimeout(3000)
      await until(
        async () => traces.length > 1,
        async () => traces,
      )
      expect(traces.map((line) => line.replace(/lost_\d+_/u, 'lost_'))).toEqual([
        `?ios-status-bar=lost_${LOST}_${LOST}_${LOST}_${LOST}_0_0_0_0_1000_${HEALTHY}_0`,
        `?ios-status-bar=lost_${LOST}_${LOST}_${LOST}_${LOST}_0_0_0_0_5000_${LOST}_48`,
      ])
    })

    test('with a field in focus too, whatever the visible part says; the keyboard alone is no reason', async () => {
      await start()
      await areas()
      await field('сообщение').click()
      await keyboard({ top: 149, height: 491 })
      await page.waitForTimeout(700)
      expect(await tag()).toContain('viewport-fit=cover')

      await page.setViewportSize({ width: 428, height: LOST })
      await until(async () => !(await tag())?.includes('viewport-fit'), tag)
      expect(await bottom()).toBe('0px')
      await field('сообщение').blur()
      await until(async () => (await bottom()) === '34px', bottom)
    })

    const starting = { ...phone, viewport: { width: 428, height: LOST } }
    test('a start that takes the whole screen until the bar comes is no loss; a loss after it is', async () => {
      await start(starting)
      await keyboard(null)
      await page.waitForTimeout(900)
      expect(await tag()).toContain('viewport-fit=cover')

      await areas()
      await resize(428, HEALTHY)
      expect(await tag()).toContain('viewport-fit=cover')
      await resize(428, LOST)
      expect(await tag()).not.toContain('viewport-fit')
    })

    test('the bar does not come at all: the edges are kept, and an inset that comes later counts', async () => {
      await start(starting)
      await page.waitForTimeout(4000)
      await until(
        async () => traces.length > 0,
        async () => traces,
      )
      expect(traces[0]).toMatch(/^\?ios-status-bar=start_[5-9]\d{3}_926_926_926_926_0_0_0_0_1000_926_47$/u)
      /* A return from the background is no second start. */
      await resize(428, LOST)
      await page.waitForTimeout(3800)
      expect(traces).toHaveLength(2)
      expect(await tag()).toContain('viewport-fit=cover')
      /* Nothing is remembered yet: the page keeps clear of the clock by the usual size of it. */
      expect(await held()).toEqual(ROOM)
      await areas()
      expect(await bottom()).toBe('34px')
    })

    test.each<[name: string, options: BrowserContextOptions, isInstalled: boolean]>([
      ['a tab of Safari', phone, false],
      ['another phone', { ...phone, userAgent: 'Mozilla/5.0 (Linux; Android 17)' }, true],
      ['a computer', { ...phone, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/150.0.0.0' }, true],
    ])('%s keeps its tag and gets no room', async (_name, options, isInstalled) => {
      await start({ ...options, viewport: { width: 428, height: LOST } }, isInstalled, { memory: MEMORY, marked: MARK })
      expect(await roomSeen()).toBe('')
      await resize(428, HEALTHY)
      await resize(428, LOST)
      await page.waitForTimeout(1500)
      expect(await tag()).toContain('viewport-fit=cover')
      expect(await held()).toEqual(NOTHING)
      expect([...traces, ...starts]).toEqual([])
    })

    test('an iPhone on its side has no status bar to lose', async () => {
      await start()
      await resize(LOST, 428)
      expect(await tag()).toContain('viewport-fit=cover')
    })

    const draggedBy = () => page.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight)
    /** What is held in the very event that tells of the new size. */
    async function heldAtOnce(width: number, height: number) {
      await page.evaluate(() => {
        document.title = ''
        addEventListener(
          'resize',
          () => (document.title = document.documentElement.style.getPropertyValue('--view-top') || 'nothing'),
          { once: true },
        )
      })
      await page.setViewportSize({ width, height })
      await page.waitForFunction(() => /^(?:nothing|\d+px)$/u.test(document.title))
      return page.title()
    }
    async function hide(): Promise<void> {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }

    test('a healthy start is remembered, once, and changes nothing', async () => {
      await start(phone, true)
      const memory = () => page.evaluate(() => localStorage.getItem('nuxt-stack:status-bars'))
      await areas()
      await resize(428, HEALTHY)
      expect(JSON.parse((await memory())!)).toEqual(MEMORY)
      expect(await held()).toEqual(NOTHING)
      expect((await edges(strip())).bottom).toBe(12)

      await page.evaluate(() => localStorage.setItem('nuxt-stack:status-bars', 'not written again'))
      await resize(428, HEALTHY)
      /* Neither typing nor a turn has anything to say of the bar. */
      await field('сообщение').click()
      await keyboard(KEYBOARD)
      await page.waitForTimeout(700)
      await resize(LOST, 428)
      expect(await memory()).toBe('not written again')
    })

    test('a start in order leaves one line: when the bar came, or that it was there already', async () => {
      const line = () =>
        until(
          async () => starts.length > 0,
          async () => starts,
        )
      await start()
      await line()
      await page.reload()
      await header().waitFor()
      await resize(428, HEALTHY)
      expect(starts).toEqual([expect.stringMatching(/^\?ios-status-bar=ok_\d+_47_0_seen$/u)])
      await page.context().close()

      starts = []
      await start(starting)
      await page.waitForTimeout(1000)
      expect(starts).toEqual([])
      const before = await page.evaluate(() => performance.now())
      await resize(428, HEALTHY)
      await resize(428, LOST)
      await resize(428, HEALTHY)
      expect(starts).toEqual([expect.stringMatching(/^\?ios-status-bar=ok_\d+_47_0$/u)])
      const at = Number(starts[0]!.split('_')[1])
      expect(at).toBeGreaterThanOrEqual(Math.floor(before))
      /* The moment it came, not the one the page was sure of it. */
      expect(at).toBeLessThan(before + 350)
    })

    interface Frame {
      head: number
      foot: number
      window: number
    }
    /** From the next load on: where the head and the foot of the shell stand on the screen of the phone in every frame. The bar is above the window. */
    const film = () =>
      page.addInitScript(() => {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync(':root { --safe-bottom: 34px }')
        document.adoptedStyleSheets.push(sheet)
        const frames: object[] = []
        Reflect.set(globalThis, 'frames_', frames)
        function shoot(): void {
          const head = document.querySelector('[data-testid=header], main')
          const foot = document.querySelector('[aria-label=сообщение], [aria-label=почта]')
          const above = screen.height - innerHeight
          if (head && foot)
            frames.push({
              head: head.getBoundingClientRect().top + above,
              foot: foot.getBoundingClientRect().bottom + above,
              window: innerHeight,
            })
          requestAnimationFrame(shoot)
        }
        requestAnimationFrame(shoot)
      })
    const frames = () => page.evaluate(() => Reflect.get(globalThis, 'frames_') as Frame[])
    const places = (seen: Frame[]) => [...new Set(seen.map(({ head, foot }) => `${head} ${foot}`))]

    describe('the last start had no bar', () => {
      const PLACES = [`${BAR} ${LOST - 34}`]
      async function startAgain(): Promise<void> {
        await start(starting, true, { memory: MEMORY })
        expect(await roomSeen()).toBe('')
        await holds(ROOM)
        await film()
        await page.reload()
        await header().waitFor()
      }

      test('the room is there in the first frame of the app, and the line says so', async () => {
        await startAgain()
        await holds(ROOM)
        await page.waitForTimeout(5000)
        await until(
          async () => traces.length > 0,
          async () => traces,
        )
        expect(traces[0]).toMatch(/^\?ios-status-bar=start_[5-9]\d{3}_926_926_926_926_0_0_0_0_1000_926_47_atonce$/u)
        expect(places(await frames())).toEqual(PLACES)
        expect(await tag()).toContain('viewport-fit=cover')
        expect(await mark()).not.toBe('')
      })

      test('the bar comes after all: nothing moves in any frame, and the next start waits for it again', async () => {
        await startAgain()
        await holds(ROOM)
        await page.setViewportSize({ width: 428, height: HEALTHY })
        await page.waitForTimeout(900)
        const seen = await frames()
        expect(new Set(seen.map((frame) => frame.window))).toEqual(new Set([LOST, HEALTHY]))
        expect(places(seen)).toEqual(PLACES)
        expect(await held()).toEqual(NOTHING)
        expect(starts).toEqual([expect.stringMatching(/^\?ios-status-bar=ok_\d+_47_0$/u)])

        expect(await mark()).toBe('')
        await page.setViewportSize({ width: 428, height: LOST })
        await page.reload()
        await header().waitFor()
        expect((await frames())[0]!.head).toBe(0)
      })

      test('the same before the late code has come, and on its side', async () => {
        await start(starting, true, { memory: MEMORY })
        await holds(ROOM)
        await film()
        const assets = join(dir, '.output/public/_nuxt')
        const names = (await readdir(assets)).filter((name) => name.endsWith('.js'))
        const texts = await Promise.all(names.map((name) => Bun.file(join(assets, name)).text()))
        await page.route(`**/${names[texts.findIndex((text) => text.includes('nuxt-stack:keyboards'))]!}`, (route) =>
          route.abort(),
        )
        await page.reload()
        await header().waitFor()
        await page.waitForTimeout(300)
        expect(await edges(strip())).toMatchObject({ top: 0, bottom: BAR })
        await page.setViewportSize({ width: 428, height: HEALTHY })
        await page.waitForTimeout(300)
        const seen = await frames()
        expect(new Set(seen.map((frame) => frame.window))).toEqual(new Set([LOST, HEALTHY]))
        expect(places(seen)).toEqual(PLACES)
        expect(await held()).toEqual(NOTHING)

        await page.setViewportSize({ width: LOST, height: 428 })
        expect(await roomSeen()).toBe('')
      })

      test('a page that scrolls itself: nothing moves either', async () => {
        await start(starting, true, { path: '/bare', memory: MEMORY })
        await holds(ROOM)
        await film()
        await page.reload()
        await field('почта').waitFor()
        await page.waitForTimeout(300)
        await page.setViewportSize({ width: 428, height: HEALTHY })
        await page.waitForTimeout(300)
        const seen = await frames()
        expect(new Set(seen.map((frame) => frame.window))).toEqual(new Set([LOST, HEALTHY]))
        expect(places(seen)).toHaveLength(1)
        expect(seen[0]!.head).toBe(BAR)
      })

      test('the styles of an earlier version serve one start; those of another screen serve none', async () => {
        await start(starting, true, { memory: MEMORY, marked: MARK })
        await holds(ROOM)
        expect(await mark()).toContain('.nuxt-stack-status-strip')
        const own = (await mark())!
        await page.context().close()

        const higher = { width: 428, height: 940 }
        await start({ ...phone, viewport: higher, screen: higher }, true, { marked: own })
        expect(await roomSeen()).toBe('')
        await page.waitForTimeout(300)
        expect(await held()).toEqual(NOTHING)
      })
    })

    test('a start without the bar: the page makes the room, and never gives up the edges', async () => {
      await start(starting, true, { memory: MEMORY })
      await holds(ROOM)
      expect(await tag()).toContain('viewport-fit=cover')
      expect((await edges(header())).top).toBe(BAR)
      await inside(field('сообщение'), { top: BAR, height: HEALTHY - 34 })
      expect(await draggedBy()).toBe(0)
      /* Nothing of the page is under the clock for iOS to blur. */
      expect(await edges(strip())).toMatchObject({ top: 0, bottom: BAR })
      const ground = (target: Locator) => target.evaluate((element) => getComputedStyle(element).backgroundColor)
      expect(await ground(strip())).toBe(await ground(page.locator('body')))

      await page.waitForTimeout(4500)
      await until(
        async () => traces.length > 0,
        async () => traces,
      )
      expect(await held()).toEqual(ROOM)
      expect(await tag()).toContain('viewport-fit=cover')
      expect(traces[0]).toMatch(/^\?ios-status-bar=start_[5-9]\d{3}_926_926_926_926_0_0_0_0_1000_926_47$/u)
    })

    test('a phone with an island: the room is as high as its own bar', async () => {
      const island = { width: 402, height: 874 }
      const memory = { '402x874 bar': 62, '402x874 bottom': 34 }
      await start({ ...phone, viewport: island, screen: island }, true, { memory })
      await holds({ top: '62px', height: '812px', bottom: '34px' })
    })

    test('the numbers of another screen are not taken; a phone with a button has a low bar and nothing at the bottom', async () => {
      const small = { width: 375, height: 667 }
      await start({ ...phone, viewport: small, screen: small }, true, { memory: { '402x874 bar': 62 } })
      await holds({ top: '20px', height: '647px', bottom: '0px' })
    })

    test.if(engine === 'chromium')('an app that goes under the clock by its own will is left there', async () => {
      await start(starting)
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } })
      await page.waitForTimeout(2000)
      expect(await held()).toEqual(NOTHING)
      expect(await mark()).toBeNull()
    })

    test.each([1000, 3000, 6000])('the bar comes %i ms after the start: the room is given back at once', async (ms) => {
      await start(starting, true, { memory: MEMORY })
      const now = await page.evaluate(() => performance.now())
      await page.waitForTimeout(Math.max(0, ms - now))
      expect(await heldAtOnce(428, HEALTHY - 1)).toBe('nothing')
      await page.waitForTimeout(1200)
      const memory = await page.evaluate(() => localStorage.getItem('nuxt-stack:status-bars'))
      expect(JSON.parse(memory!)).toMatchObject({ '428x926 bar': BAR + 1 })
      expect(await held()).toEqual(NOTHING)
      expect((await edges(header())).top).toBe(0)
      expect((await edges(strip())).bottom).toBe(12)
    })

    test('lost on a return: the phone is given half a second to bring it back, and then the page makes the room', async () => {
      await start()
      await areas()
      await resize(428, HEALTHY)
      await page.evaluate(() => {
        const { style } = document.documentElement
        new MutationObserver(() => {
          if (style.getPropertyValue('--view-top') !== '') document.body.dataset['hadRoom'] = ''
        }).observe(document.documentElement, { attributes: true })
      })
      await page.setViewportSize({ width: 428, height: LOST })
      await until(async () => !(await tag())?.includes('viewport-fit'), tag)
      await page.setViewportSize({ width: 428, height: HEALTHY - 1 })
      await page.waitForTimeout(1200)
      expect(await page.locator('body').getAttribute('data-had-room')).toBeNull()
      /* What a page without `viewport-fit=cover` measures is not remembered. */
      const memory = await page.evaluate(() => localStorage.getItem('nuxt-stack:status-bars'))
      expect(JSON.parse(memory!)).toEqual(MEMORY)

      /* Once more, with nothing left to give up. */
      await page.setViewportSize({ width: 428, height: LOST })
      await holds(ROOM)
      expect((await edges(header())).top).toBe(BAR)
      /* It says nothing of how the next start will be. */
      expect(await mark()).toBe('')
    })

    test('typing with the room held: below the clock, above the keys, and the room is still there afterwards', async () => {
      await start(starting, true, { memory: MEMORY })
      await holds(ROOM)
      await field('сообщение').click()
      await keyboard(null)
      await page.waitForTimeout(600)
      expect(await held()).toEqual(ROOM)

      const seen = { top: 200, height: 500 }
      await keyboard(seen)
      await holds({ top: `${200 + BAR}px`, height: `${500 - BAR}px`, bottom: '0px' })
      expect((await edges(header())).top).toBe(200 + BAR)
      await inside(field('сообщение'), seen)
      expect(await edges(strip())).toMatchObject({ top: 200, bottom: 200 + BAR })
      /* A popover counts down to the keys, and they are where the phone says. */
      expect(await page.evaluate(() => visualViewport!.height)).toBe(500)

      await field('сообщение').blur()
      await keyboard(null)
      await holds(ROOM)
      await page.waitForTimeout(600)
      expect(await held()).toEqual(ROOM)
      await inside(field('сообщение'), { top: BAR, height: HEALTHY - 34 })
    })

    test('a button in focus is not scrolled to when the room is made', async () => {
      await start()
      await areas()
      await resize(428, HEALTHY)
      const button = page.getByRole('button', { name: 'Уведомить' })
      await button.focus()
      await page.getByText('строка 60', { exact: true }).scrollIntoViewIfNeeded()
      const { top } = await edges(button)
      expect(top).toBeLessThan(0)
      await page.setViewportSize({ width: 428, height: LOST })
      await holds(ROOM)
      await page.waitForTimeout(600)
      expect((await edges(button)).top).toBeLessThan(0)
    })

    test('on its side there is no room, and turned back there is, without waiting', async () => {
      await start(starting, true, { memory: MEMORY })
      await holds(ROOM)
      expect(await heldAtOnce(LOST, 428)).toBe('nothing')
      await keyboard(null)
      await page.waitForTimeout(600)
      expect((await edges(header())).top).toBe(0)
      expect((await edges(strip())).bottom).toBe(12)
      expect(await heldAtOnce(428, LOST)).toBe(`${BAR}px`)

      /* Turned, the phone tells only of the bar above the keys: others get the number without the room taken off. */
      await field('сообщение').click()
      await keyboard({ top: 68, height: LOST - 68 })
      await holds({ top: `${68 + BAR}px`, height: `${LOST - 400 - BAR}px`, bottom: '0px' })
      expect(await page.evaluate(() => visualViewport!.height)).toBe(LOST - 400)
    })

    test('windows and a notice at the top keep clear of the clock', async () => {
      await start(starting, true, { memory: MEMORY })
      await holds(ROOM)
      /* A project that keeps its notices at the top. */
      const notices = page.locator('ol[data-slot=viewport]')
      await notices.evaluate((element) => element.classList.add('top-4'))
      expect((await edges(notices)).top).toBe(BAR + 16)
      for (const button of ['Во весь экран', 'Сбоку']) {
        await press(button)
        const dialog = page.getByRole('dialog')
        await dialog.getByRole('button', { name: 'Готово' }).waitFor()
        await inside(dialog, { top: BAR, height: HEALTHY })
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
      }
      await press('Окно')
      await inside(page.getByRole('dialog'), { top: BAR, height: HEALTHY - 34 })
    })

    test('a page that scrolls itself gets the room at its top, and nothing to be dragged by', async () => {
      await start(starting, true, { path: '/bare', memory: MEMORY })
      await holds(ROOM)
      expect((await edges(page.locator('main'))).top).toBe(BAR)
      expect(await draggedBy()).toBe(0)
      await page.addStyleTag({ content: '@layer utilities { .h-svh { height: 100svh } }' })
      await page.locator('main').evaluate((element) => element.classList.replace('min-h-svh', 'h-svh'))
      expect(await draggedBy()).toBe(0)

      /* A field under the clock is not seen. */
      await page.addStyleTag({ content: 'main { padding-bottom: 1500px !important }' })
      await page.evaluate(() => scrollTo(0, 0))
      const { top } = await edges(field('почта'))
      await page.evaluate((by) => scrollBy(0, by), top - 5)
      await field('почта').evaluate((element) => element.focus({ preventScroll: true }))
      await keyboard({ top: 0, height: 536 })
      await inside(field('почта'), { top: BAR, height: 536 - BAR })

      await page.setViewportSize({ width: 428, height: HEALTHY })
      await until(
        () => page.evaluate(() => getComputedStyle(document.body).paddingTop === '0px'),
        () => page.evaluate(() => getComputedStyle(document.body).paddingTop),
      )
    })

    test.each([
      ['before the first look', 300, 1],
      ['between the looks', 1500, 2],
    ])('the person leaves %s: the last one is sent then, once, with its own time', async (_name, wait, lines) => {
      await start()
      await resize(428, HEALTHY)
      await page.setViewportSize({ width: 428, height: LOST })
      await until(async () => !(await tag())?.includes('viewport-fit'), tag)
      await page.waitForTimeout(wait)
      await hide()
      await hide()
      await page.waitForTimeout(5000)
      expect(traces).toHaveLength(lines)
      const [after, height, room] = traces.at(-1)!.split('_').slice(-3).map(Number)
      expect(after).toBeGreaterThanOrEqual(wait)
      expect(after).toBeLessThan(wait + 900)
      expect([height, room]).toEqual([LOST, wait > 1000 ? BAR : 0])
    })
  })

  describe('the picture an iPhone shows before the first paint of an app', () => {
    const SCREEN = { width: 428, height: 926 }
    const link = () => page.locator('link[rel="apple-touch-startup-image"]')
    /** Its size, and the colour of its first and last pixel. */
    const picture = () =>
      link().evaluate(async (element) => {
        const image = new Image()
        image.src = (element as HTMLLinkElement).href
        await image.decode()
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
        const context = canvas.getContext('2d')!
        context.drawImage(image, 0, 0)
        const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].join(' ')
        return { size: [image.width, image.height], colours: [at(0, 0), at(image.width - 1, image.height - 1)] }
      })
    const phone = { userAgent: IPHONE, viewport: SCREEN, screen: SCREEN, deviceScaleFactor: 3 }

    test('is as large as the screen and in the ground of the theme the app has, drawn anew with it', async () => {
      await open('/shell', { ...phone, colorScheme: 'light' })
      await link().waitFor({ state: 'attached' })
      expect(await picture()).toEqual({ size: [1284, 2778], colours: ['255 255 255 255', '255 255 255 255'] })
      await page.evaluate(() => document.documentElement.classList.replace('light', 'dark'))
      await until(async () => (await picture()).colours[0] !== '255 255 255 255', picture)
      const { colours } = await picture()
      expect(new Set(colours).size).toBe(1)
      expect(Number(colours[0]!.split(' ')[0])).toBeLessThan(60)
      expect(await link().count()).toBe(1)
    })

    test.each([
      ['an installed app has its own already', { ...phone }, true],
      ['another phone does not ask for it', { viewport: PHONE }, false],
    ] as const)('%s', async (_, options, isInstalled) => {
      await open('/shell', options, isInstalled)
      await page.waitForTimeout(1500)
      expect(await link().count()).toBe(0)
    })
  })

  test.each([
    ['an installed iPhone', IPHONE, true, 'none'],
    ['an installed iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', true, 'none'],
    ['an installed iPhone, the site has no manifest', IPHONE, 'no manifest', 'none'],
    ['a tab, where it reloads the page', IPHONE, false, 'auto'],
    ['an installed Android', 'Mozilla/5.0 (Linux; Android 17)', true, 'auto'],
  ] as const)('a finger on the header does not drag the page: %s', async (_name, userAgent, isInstalled, expected) => {
    await open('/shell', { userAgent, screen: { width: PHONE.width, height: 891 } }, isInstalled)
    await header().waitFor()
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe(expected)
  })
})
