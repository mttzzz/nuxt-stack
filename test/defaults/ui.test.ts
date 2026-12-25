import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, chromium, type Page } from 'playwright-core'

import { measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The stock look of Nuxt UI in a production build of a project that configured nothing for it. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

/* Name of the build file that contains this text. */
async function chunkWith(text: string): Promise<string> {
  const assets = join(dir, '.output/public/_nuxt')
  for (const name of await readdir(assets)) {
    if (name.endsWith('.js') && (await Bun.file(join(assets, name)).text()).includes(text)) return name
  }
  throw new Error(`в сборке нет файла с текстом «${text}»`)
}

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

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.close())

  async function open(width = 1366): Promise<void> {
    page = await browser.newPage({ viewport: { width, height: 768 } })
    await page.goto(origin)
    await page.getByRole('button', { name: 'короткая' }).waitFor()
  }

  describe('подсказка', () => {
    async function tooltip(button: string) {
      await page.getByRole('button', { name: button, exact: true }).hover()
      const content = page.locator('[data-slot="content"][data-state$="open"]')
      await content.waitFor()
      /* The appear animation is a scale: we measure the size without it. */
      return content.evaluate((element) => {
        const text = element.querySelector('[data-slot="text"]')!
        const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight)
        const { offsetWidth: width, offsetHeight: height } = element as HTMLElement
        return {
          width,
          height,
          lines: Math.round(text.clientHeight / lineHeight),
          isCut: text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight,
        }
      })
    }

    test('короткая — в одну строку, прежней высоты', async () => {
      await open()
      expect(await tooltip('короткая')).toMatchObject({ height: 24, lines: 1 })
    })

    test('длинная — узкой колонкой и целиком, а не строкой во весь экран', async () => {
      await open()
      const { width, lines, isCut } = await tooltip('длинная')
      expect(width).toBeLessThanOrEqual(256)
      expect(lines).toBeGreaterThan(3)
      expect(isCut).toBe(false)
    })

    test('перевод строки в тексте виден', async () => {
      await open()
      expect(await tooltip('две строки')).toMatchObject({ lines: 2 })
    })

    test('слово длиннее колонки переносится, а не вылезает', async () => {
      await open()
      const { width, isCut } = await tooltip('без пробелов')
      expect(width).toBeLessThanOrEqual(256)
      expect(isCut).toBe(false)
    })

    test('ширина, заданная на месте, главнее', async () => {
      await open()
      expect((await tooltip('своя')).width).toBeLessThanOrEqual(96)
    })
  })

  describe('список выбора', () => {
    async function list(name: string) {
      const field = page.getByLabel(name, { exact: true })
      await field.click()
      const options = page.getByRole('option')
      await options.first().waitFor()
      const content = page.locator('[data-slot="content"][data-state="open"]').last()
      /* The appear animation is a scale: we measure the size without it. */
      await content.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))
      return {
        field: (await field.boundingBox())!.width,
        list: (await content.boundingBox())!,
        isCut: await options
          .first()
          .locator('[data-slot="itemLabel"]')
          .evaluate((label) => label.scrollWidth > label.clientWidth),
      }
    }

    test.each([
      ['длинный список', 374, 768],
      /* It has its own limit, from `app.config.ts`, but grows the stock way: the field is 160. */
      ['длинный с поиском', 320, 320],
    ])('%s: целиком в экране, названия не обрезаны', async (name, phone, desktop) => {
      for (const [screen, limit] of [
        [390, phone],
        [1366, desktop],
      ] as const) {
        await open(screen)
        const { list: box, isCut } = await list(name)
        expect({ width: Math.round(box.width), isCut }).toEqual({ width: limit, isCut: false })
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(screen)
        if (screen === 390) await page.close()
      }
    })

    test.each(['окно строк с поиском', 'окно строк с вводом'])('%s: длинные названия не налезают', async (name) => {
      await open()
      await list(name)
      const rows = await page
        .getByRole('option')
        .evaluateAll((options) => options.map((option) => option.getBoundingClientRect().toJSON() as DOMRect))
      expect(rows).toHaveLength(3)
      const overlaps = rows.slice(1).map(({ top }, index) => Math.max(0, Math.round(rows[index]!.bottom - top)))
      expect(overlaps).toEqual([0, 0])
    })

    test('короткие названия — список шириной с поле', async () => {
      await open()
      const { field, list: box } = await list('короткий список')
      expect(Math.abs(box.width - field)).toBeLessThan(1)
    })
  })

  describe('пустая таблица', () => {
    /* The block in the cell versus the visible part of the table; `inner` is what the user reads. */
    async function placeOf(name: string, width: number, inner = '[data-slot="title"]') {
      page = await browser.newPage({ viewport: { width, height: 768 } })
      await page.goto(`${origin}/table`)
      return page.getByTestId(name).evaluate((root, selector) => {
        const measure = () => {
          const block = root.querySelector('td > *')!.getBoundingClientRect()
          const words = root.querySelector(selector)!.getBoundingClientRect()
          const view = root.getBoundingClientRect()
          return {
            isCut: words.left < view.left || words.right > view.right,
            shift: Math.round(Math.abs(words.left + words.width / 2 - (view.left + view.width / 2))),
            width: Math.round(block.width),
          }
        }
        const start = measure()
        const canScroll = root.scrollWidth > root.clientWidth
        root.scrollLeft = root.scrollWidth
        return { start, end: measure(), canScroll, view: root.clientWidth }
      }, inner)
    }

    test.each([
      ['широкая', 390],
      ['узкая', 390],
      ['широкая', 1024],
      ['широкая', 1440],
      ['со своими отступами', 390],
    ])('%s, ширина экрана %i: слова по центру видимой части, и после прокрутки тоже', async (name, width) => {
      const { start, end, canScroll } = await placeOf(name, width)
      expect(canScroll).toBe(true)
      for (const { isCut, shift } of [start, end]) expect([isCut, shift <= 1]).toEqual([false, true])
    })

    test('таблица помещается: вбок не прокручивается, рамка пустого места — во всю ширину, как у Nuxt UI', async () => {
      const { start, canScroll, view } = await placeOf('узкая', 1440)
      expect(canScroll).toBe(false)
      expect(start).toEqual({ isCut: false, shift: 0, width: view })
    })

    test('загрузка: скелетон виден и на телефоне', async () => {
      const { start, view } = await placeOf('ждёт', 390, 'td > div > div')
      expect(start).toEqual({ isCut: false, shift: 0, width: view })
    })

    test('строка без блока остаётся там, где её поставил Nuxt UI', async () => {
      const { start } = await placeOf('строка', 1440, 'td > span')
      expect(start.shift).toBe(0)
    })
  })

  test('полоса прокрутки тонкая, а утилита проекта главнее', async () => {
    await open()
    const widths = () =>
      page.getByTestId('scroll').evaluateAll((boxes) => boxes.map((box) => getComputedStyle(box).scrollbarWidth))
    expect(await widths()).toEqual(['thin', 'none'])
  })

  test('words about a state can be read on a light page; the dark theme and the shades of a project stay', async () => {
    page = await browser.newPage({ colorScheme: 'light' })
    await page.goto(`${origin}/colors`)
    /** Contrast of the words with what is behind them, over white: success, warning, error, each on a pale badge and on a solid one. */
    const contrasts = (section: string) =>
      page
        .getByTestId(section)
        .locator('[data-slot="base"]')
        .evaluateAll((badges) => {
          const context = document.createElement('canvas').getContext('2d')!
          const lightness = (...layers: string[]): number => {
            for (const layer of ['#fff', ...layers]) {
              context.fillStyle = layer
              context.fillRect(0, 0, 1, 1)
            }
            const [red = 0, green = 0, blue = 0] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => {
              const share = value / 255
              return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
            })
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue
          }
          return badges.map((badge) => {
            const { color, backgroundColor } = getComputedStyle(badge)
            const [dark = 0, light = 0] = [lightness(backgroundColor), lightness(backgroundColor, color)].toSorted(
              (left, right) => left - right,
            )
            return (light + 0.05) / (dark + 0.05)
          })
        })
    const shades = (section: string) =>
      page.getByTestId(section).evaluate((element) => {
        const style = getComputedStyle(element)
        const same = (name: string, shade: number): boolean =>
          style.getPropertyValue(`--ui-${name}`) === style.getPropertyValue(`--ui-color-${name}-${String(shade)}`)
        return { isBright: ['success', 'warning', 'error'].map((name) => same(name, 400)), brand: same('primary', 500) }
      })

    await page.getByTestId('page').waitFor()
    for (const section of ['page', 'light']) {
      const found = await contrasts(section)
      expect(found).toHaveLength(6)
      expect(Math.min(...found)).toBeGreaterThan(4.5)
    }
    expect((await shades('page')).brand).toBe(true)
    expect((await shades('dark')).isBright).toEqual([true, true, true])
    expect(
      await page.getByTestId('own').evaluate((element) => getComputedStyle(element).getPropertyValue('--ui-warning')),
    ).toBe('#010203')

    await page.evaluate(() => {
      document.documentElement.classList.remove('light')
      document.documentElement.classList.add('dark')
    })
    expect((await shades('page')).isBright).toEqual([true, true, true])
  })

  test('диктору шаги не считают по-английски', async () => {
    await open()
    expect(await page.getByText('Первый').isVisible()).toBe(true)
    expect(await page.getByRole('status').filter({ hasText: 'Step' }).count()).toBe(0)
  })

  describe('колесо мыши над числом', () => {
    const field = (name: string) => page.getByLabel(name, { exact: true })
    const values = () => page.getByTestId('wheel').innerText()

    test.each(['сумма', 'родное'])('%s: число на месте, страница едет, курсор в поле', async (name) => {
      await open()
      await field(name).click()
      const events = await field(name).evaluateHandle((input) => {
        const seen: string[] = []
        for (const type of ['blur', 'focus', 'change', 'input']) input.addEventListener(type, () => seen.push(type))
        return seen
      })
      await page.mouse.wheel(0, 100)
      await page.waitForFunction(() => scrollY > 0)
      await page.mouse.wheel(0, -1000)
      await page.waitForFunction(() => scrollY === 0)
      expect(await values()).toBe('1500 1500')
      expect(await field(name).evaluate((input) => input === document.activeElement)).toBe(true)
      expect(await events.jsonValue()).toEqual([])
    })

    test.each([
      ['сумма', '1501 1500'],
      ['родное', '1500 1501'],
    ])('%s: стрелки после прокрутки меняют число', async (name, expected) => {
      await open()
      await field(name).click()
      await page.mouse.wheel(0, 100)
      await page.waitForFunction(() => scrollY > 0)
      await page.keyboard.press('ArrowUp')
      await page.waitForFunction(
        (text) => document.querySelector('[data-testid="wheel"]')?.textContent === text,
        expected,
      )
    })
  })

  test('Home, End и страничные клавиши двигают каретку, а не число', async () => {
    await open()
    const field = page.getByLabel('пределы', { exact: true })
    await field.click()
    for (const key of ['End', 'PageDown', 'PageUp', 'Home']) await page.keyboard.press(key)
    expect(await field.inputValue()).toBe('5')
    expect(await field.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(0)
    /* The arrow key changes it, as before. */
    await page.keyboard.press('ArrowUp')
    expect(await field.inputValue()).toBe('6')
  })

  test('рубль: на экране один знак, а копируется «BYN»; разрядка заголовка его не ломает', async () => {
    await open()
    await page.evaluate(() => document.fonts.ready)
    /* Width of «BYN» in fractions of the font size: the sign is narrower than «N» plus «Y», letters are twice as wide. */
    const amount = (text: string) =>
      page.getByText(text).evaluate((element) => {
        const node = element.firstChild!
        const range = document.createRange()
        range.setStart(node, node.textContent!.length - 3)
        range.setEnd(node, node.textContent!.length)
        const width = range.getBoundingClientRect().width / Number.parseFloat(getComputedStyle(element).fontSize)
        range.selectNodeContents(element)
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(range)
        const isMono = getComputedStyle(element).fontFamily.includes('monospace')
        return { isSign: width > 0.4 && width < 1, isMono, copied: getSelection()!.toString() }
      })
    expect(await amount('1 500,50')).toEqual({ isSign: true, isMono: false, copied: '1\u00A0500,50\u00A0BYN' })
    expect(await amount('2 500,50')).toEqual({ isSign: true, isMono: false, copied: '2\u00A0500,50\u00A0BYN' })
    expect(await amount('3 500,50')).toEqual({ isSign: false, isMono: false, copied: '3\u00A0500,50\u00A0BYN' })
    expect(await amount('4 500,50')).toEqual({ isSign: true, isMono: true, copied: '4\u00A0500,50\u00A0BYN' })
  })

  describe('код страницы, на которую ведёт ссылка', () => {
    const loads = async (text = 'страница по ссылке'): Promise<number[]> => {
      const target = await chunkWith(text)
      return page.evaluate((file) => {
        const [shown] = performance.getEntriesByName('ссылки на экране')
        const files = performance.getEntriesByType('resource').filter(({ name }) => name.endsWith(file))
        return files.map(({ startTime }) => startTime - shown!.startTime)
      }, target)
    }
    const until = async (condition: () => Promise<boolean>): Promise<void> => {
      for (let attempt = 0; attempt < 200 && !(await condition()); attempt += 1) await page.waitForTimeout(50)
      expect(await condition()).toBe(true)
    }

    /* `isEndless`: the first screen never finishes, so prefetching never starts. */
    async function openLinks(isEndless = false): Promise<void> {
      page = await browser.newPage()
      if (isEndless) {
        await page.addInitScript(() => {
          const { setTimeout: start } = globalThis
          const skip = (run: () => void, ms: number) => (ms === 3000 ? (document.title = 'ждём') : start(run, ms))
          Object.assign(globalThis, { setTimeout: skip })
        })
      }
      await page.goto(`${origin}/links`)
      if (isEndless) await until(async () => (await page.title()) === 'ждём')
    }
    const link = () => page.getByRole('link', { name: 'пункт меню' })
    const target = () => page.getByText('страница по ссылке')

    test('видимая ссылка: едет, но после первого экрана', async () => {
      await openLinks()
      await until(async () => (await loads()).length > 0)
      const [afterShown, ...rest] = await loads()
      expect([afterShown! >= 2990, rest]).toEqual([true, []])
    })

    test('щелчок раньше этого срока ничего не ждёт', async () => {
      await openLinks(true)
      await link().click()
      await target().waitFor()
      expect(await loads()).toHaveLength(1)
    })

    /* That it does not come too early is held by the measurement of the first screen below: Chromium may ask for it ahead by a hint of its own, `prefetch`. */
    test('a tab that is never idle: the code of a notice comes all the same', async () => {
      page = await browser.newPage()
      await page.addInitScript(() => {
        const requestIdleCallback = (run: () => void, { timeout = 1e6 }: { timeout?: number } = {}) =>
          setTimeout(run, timeout)
        Object.assign(globalThis, { requestIdleCallback })
      })
      await page.goto(`${origin}/links`)
      await until(async () => (await loads('toast.close')).length > 0)
    })

    /* Safari never asks again for a module that has failed; there Nuxt UI takes this code a millisecond after the start, not when the tab is idle. */
    test.skipIf(engine === 'webkit')(
      'the network died before the code of a notice came: a later click still brings the words',
      async () => {
        const [notice, wanted] = [await chunkWith('toast.close'), await chunkWith('страница по ссылке')]
        page = await browser.newPage()
        let isDown = false
        let hasNotice = false
        await page.route('**/*', (route) => {
          const file = route.request().url().split('/').at(-1)
          /* What a notice is made of can be had again, the page and the site cannot. */
          const isAlive = hasNotice ? file!.endsWith('.js') && file !== wanted : !isDown && file !== notice
          return isAlive ? route.continue() : route.abort()
        })
        await page.goto(`${origin}/links`)
        await link().waitFor()
        isDown = true
        const title = page.locator('[data-slot="title"]').filter({ hasText: 'Страница не открылась' })
        const isTold = page.evaluate(
          () => new Promise((resolve) => window.addEventListener('app:page-unreachable', resolve, { once: true })),
        )
        await link().click()
        await isTold
        await page.waitForTimeout(300)
        expect(await title.count()).toBe(0)

        hasNotice = true
        await link().click()
        await title.waitFor()
        expect(await title.count()).toBe(1)
      },
    )

    test('the code of a notice was lost to a short break: it comes with the network, and the next loss has words', async () => {
      const [notice, wanted] = [await chunkWith('toast.close'), await chunkWith('страница по ссылке')]
      page = await browser.newPage()
      /* The page behind the link never comes, or it would have been fetched ahead and opened without a network. */
      await page.route(`**/${wanted}`, (route) => route.abort())
      let isLost = false
      await page.route(`**/${notice}`, (route) => {
        isLost = true
        return route.abort()
      })
      await page.goto(`${origin}/links`)
      await until(async () => isLost)
      /* Both Nuxt UI and, three seconds later, the package have their try. */
      await page.waitForTimeout(4000)
      /* The first click has no words yet, and what it left behind must not swallow those of the next one. */
      await page.context().setOffline(true)
      await link().click()
      await page.waitForTimeout(300)
      await page.context().setOffline(false)
      await page.unroute(`**/${notice}`)
      const asked = page.waitForResponse(`**/${notice}`)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await asked
      await page.waitForTimeout(500)
      await page.context().setOffline(true)
      await link().click()
      await page.locator('[data-slot="title"]').filter({ hasText: 'Страница не открылась' }).waitFor()
    })

    test('сети нет: страница на месте, сказано почему, а «Повторить» открывает другую', async () => {
      await openLinks(true)
      /* Nuxt UI takes the code of a notice separately, once the tab is idle. */
      await until(async () => (await loads('toast.close')).length > 0)
      const documents: string[] = []
      page.on('request', (request) => {
        if (request.isNavigationRequest()) documents.push(request.url())
      })
      await page.context().setOffline(true)
      await link().click()
      /* The visually hidden screen reader label reads the same words too. */
      const slot = (name: string, text: string) => page.locator(`[data-slot="${name}"]`).filter({ hasText: text })
      await slot('title', 'Страница не открылась').waitFor()
      await slot('description', 'Нет сети.').waitFor()
      expect(await link().isVisible()).toBe(true)
      /* Above the notice the page takes the click, on the notice the notice does. */
      const isNotice = (dy: number) =>
        page.locator('[data-slot="base"][data-front]').evaluate((notice, offset) => {
          const { x, y } = notice.getBoundingClientRect()
          return (
            document.elementFromPoint(x + 20, y + offset)!.closest('[role="region"], [data-slot="viewport"]') !== null
          )
        }, dy)
      expect([await isNotice(-8), await isNotice(8)]).toEqual([false, true])

      /* Still offline: the notice must stay. Nuxt UI drops a toast 200 ms after its button closed it. */
      await page.getByRole('button', { name: 'Повторить' }).click()
      await page.waitForTimeout(800)
      expect(await slot('title', 'Страница не открылась').count()).toBe(1)

      await page.context().setOffline(false)
      await page.getByRole('button', { name: 'Повторить' }).click()
      await target().waitFor()
      await slot('title', 'Страница не открылась').waitFor({ state: 'detached' })
      expect(documents).toEqual([])
    })
  })

  describe('точка и запятая в числе', () => {
    const decimals = () => page.getByTestId('decimal').innerText()

    async function put(name: string, text: string, isPaste: boolean): Promise<void> {
      await page.getByLabel(name, { exact: true }).click()
      if (isPaste) {
        await page.evaluate((value) => {
          const data = new DataTransfer()
          data.setData('text/plain', value)
          const event = new InputEvent('beforeinput', {
            dataTransfer: data,
            inputType: 'insertFromPaste',
            bubbles: true,
            cancelable: true,
          })
          /* The insertion itself is the browser's job: it happens if nobody cancelled it. */
          if (document.activeElement!.dispatchEvent(event)) document.execCommand('insertText', false, value)
        }, text)
      } else {
        await page.keyboard.type(text)
      }
      await page.keyboard.press('Tab')
    }

    test.each([
      ['12.50', '12.5'],
      ['12,50', '12.5'],
      ['1500.5', '1500.5'],
      ['-5.5', '-5.5'],
      ['12..5', '12.5'],
      ['1500', '1500'],
    ])('набрали %s в русском поле', async (text, value) => {
      await open()
      await put('по-русски', text, false)
      expect(await decimals()).toBe(`${value} пусто`)
    })

    test.each([
      ['1234.56', '1234.56'],
      [' 1 234.56 ', '1234.56'],
      ['1,234.56', '1234.56'],
      ['1.234,56', '1234.56'],
      ['1234,56', '1234.56'],
      /* Whether it is one and a half thousand or one and a half is unknown: an empty field is more honest than a guessed amount. */
      ['1.500', 'пусто'],
    ])('вставили %s в русское поле', async (text, value) => {
      await open()
      await put('по-русски', text, true)
      expect(await decimals()).toBe(`${value} пусто`)
    })

    test.each(['1234.56', '1,234.56'])('в английском поле %s — как прежде: запятая там делит тысячи', async (text) => {
      await open()
      await put('по-английски', text, false)
      expect(await decimals()).toBe('пусто 1234.56')
    })

    test('точка посреди числа, и «Отменить» её убирает', async () => {
      await open()
      await put('по-русски', '1250', false)
      const field = page.getByLabel('по-русски', { exact: true })
      await field.click()
      const saved = await field.inputValue()
      await field.evaluate((input: HTMLInputElement) => input.setSelectionRange(3, 3))
      await page.keyboard.type('.')
      expect(await field.inputValue()).toBe(`${saved.slice(0, 3)},${saved.slice(3)}`)
      await page.keyboard.press('Control+z')
      expect(await field.inputValue()).toBe(saved)
      await field.evaluate((input: HTMLInputElement) => input.setSelectionRange(3, 3))
      await page.keyboard.type('.')
      await page.keyboard.press('Tab')
      expect(await decimals()).toBe('12.5 пусто')
    })
  })
})

/* On a busy machine a page is slower than the pause, and its weight would depend on the machine. */
test('what the package leaves for later is not the first screen, however slow the page is', async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  await page.addInitScript(() => {
    setTimeout(() => document.body.append(document.createElement('hr')), 5000)
  })
  const { files } = await measureFirstScreen(page, `${origin}/links`, 'hr')
  await browser.close()
  const names = files.map(({ url }) => url.split('/').at(-1))
  expect(names.length).toBeGreaterThan(1)
  expect(names).not.toContain(await chunkWith('toast.close'))
  expect(names).not.toContain(await chunkWith('страница по ссылке'))
})
