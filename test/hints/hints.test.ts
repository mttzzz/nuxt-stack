import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* A bare icon says its name: who speaks, who is silent, when a hint comes and goes. */
setDefaultTimeout(60_000)

const portals: { dir: string; server: ReturnType<typeof spawnServer>; origin: string }[] = []

async function start(env: Record<string, string>): Promise<void> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, env)
  const server = spawnServer(dir, {})
  portals.push({ dir, server, origin: await listeningUrl(server) })
}

beforeAll(async () => {
  await start({})
  await start({ WITHOUT_HINTS: '1' })
}, 240_000)

afterAll(async () => {
  for (const { dir, server } of portals) {
    server.kill()
    await server.exited
    await removeFixture(dir)
  }
})

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let asked: string[]
  let errors: string[]
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await context.close()
    expect(errors).toEqual([])
  })

  const at = (id: string): Locator => page.getByTestId(id)
  /* A tooltip that is going away is not one any more. */
  const hints = (): Promise<string[]> =>
    page
      .locator('[data-dismissable-layer]:not([data-state=closed]) > [role=tooltip]')
      .evaluateAll((all) => all.map((one) => one.textContent))
  const says = (words: string) => expect.poll(hints, { timeout: 3_000 }).toEqual([words])
  /** Longer than any delay of the page. */
  const isSilent = async (): Promise<void> => {
    await page.waitForTimeout(450)
    expect(await hints()).toEqual([])
  }
  async function middleOf(id: string): Promise<[x: number, y: number]> {
    const { x, y, width, height } = (await at(id).boundingBox())!
    return [x + width / 2 + 1, y + height / 2 + 1]
  }
  const away = (): Promise<void> => page.mouse.move(1, 1)

  async function open(
    path = '/',
    {
      isWoken = true,
      origin = portals[0]!.origin,
      ...options
    }: BrowserContextOptions & { isWoken?: boolean; origin?: string } = {},
  ): Promise<void> {
    context = await browser.newContext({ viewport: { width: 1200, height: 900 }, ...options })
    page = await context.newPage()
    asked = []
    errors = []
    page.on('pageerror', ({ message }) => errors.push(message))
    page.on('request', (request) => {
      if (request.url().endsWith('.js')) asked.push(request.url())
    })
    await page.goto(origin + path)
    await page.locator('main, table').first().waitFor()
    await page.waitForLoadState('networkidle')
    if (!isWoken) return
    await page.mouse.move(2, 2)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(100)
  }

  describe('who speaks', () => {
    test.each([
      ['plain', 'Удалить заявку'],
      ['off', 'Отправить: сначала заполните поля'],
      ['own', 'Своя подсказка'],
      ['unseen', 'Фильтры заявок'],
      ['count', 'Уведомления, новых: 3'],
      ['mark', 'Есть ошибки'],
      ['logo', 'На главную'],
      ['block-words', 'Занято с 10 до 12'],
      ['block-button', 'Убрать встречу'],
      ['cut', 'Название, которое не поместилось'],
      ['menu', 'Действия'],
    ])('%s', async (id, words) => {
      await open()
      await at(id).hover({ force: true })
      await says(words)
      await away()
      await expect.poll(hints).toEqual([])
    })

    test('an icon of a choice of one', async () => {
      await open()
      await at('toggle').locator('button').nth(1).hover()
      await says('Карточками')
    })

    test('the cross of a window, over the window', async () => {
      await open()
      await at('window').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).hover()
      await says('Закрыть')
      /* Nothing is painted over it. The hint lets the mouse through, so the question is asked with that taken away. */
      const isOnTop = await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-dismissable-layer]:has(> [role=tooltip])')!
        box.style.pointerEvents = 'auto'
        const { left, top, width, height } = box.getBoundingClientRect()
        return box.contains(document.elementFromPoint(left + width / 2, top + height / 2))
      })
      expect(isOnTop).toBe(true)
    })

    test('a long name is several lines no wider than any other tooltip', async () => {
      await open()
      await at('long').hover()
      await expect.poll(hints).toHaveLength(1)
      const box = await page.locator('[data-slot=content]:has(> [role=tooltip])').boundingBox()
      expect(box!.width).toBeLessThanOrEqual(256)
      expect(box!.height).toBeGreaterThan(40)
    })
  })

  describe('who is silent', () => {
    test.each(['words', 'hushed', 'title', 'link', 'avatar', 'switch', 'checkbox', 'cover', 'fits'])(
      '%s',
      async (id) => {
        await open()
        await at(id).hover({ position: id === 'link' ? { x: 5, y: 8 } : undefined, force: true })
        await isSilent()
      },
    )

    test('the arrow of a field with a list, and a menu that is open', async () => {
      await open()
      await page.locator('[aria-haspopup=listbox][tabindex="-1"]').hover()
      await isSilent()
      await at('menu').click()
      await page.getByRole('menu').waitFor()
      await away()
      await at('menu').hover({ force: true })
      await isSilent()
    })
  })

  test('the delay is that of the project, and there is none along a row', async () => {
    await open('/?delay=1000')
    await at('plain').hover()
    await page.waitForTimeout(600)
    expect(await hints()).toEqual([])
    await says('Удалить заявку')
    await at('fold').hover()
    await page.waitForTimeout(100)
    expect(await hints()).toEqual(['Свернуть'])
    /* To a tooltip of the project and back: one at a time. */
    await at('own').hover()
    await says('Своя подсказка')
    /* A hand comes in several moves. */
    await page.mouse.move(...(await middleOf('plain')), { steps: 8 })
    await says('Удалить заявку')
  })

  /* The browser would write the address over the corner of the page again. */
  test('a link of an icon is still without its address under the mouse', async () => {
    await open()
    await at('logo').hover()
    await says('На главную')
    await page.mouse.move(...(await middleOf('logo')))
    expect(await at('logo').getAttribute('href')).toBeNull()
  })

  /* The mouse crosses the gap while the last one is still going away. */
  test('from icon to icon over the gap between them', async () => {
    await open()
    await page.addStyleTag({
      content: '[data-state=closed]:has(> [role=tooltip]) { animation-duration: 5s !important }',
    })
    await at('plain').hover()
    await says('Удалить заявку')
    await away()
    await page.waitForTimeout(50)
    await at('fold').hover()
    await says('Свернуть')
    await page.waitForTimeout(200)
    expect(await hints()).toEqual(['Свернуть'])
  })

  test('a large block has its hint at the mouse, an icon under itself', async () => {
    await open()
    const box = (await at('block').boundingBox())!
    await page.mouse.move(box.x + 330, box.y + 30)
    await says('Занято с 10 до 12')
    const hint = (await page.locator('[data-slot=content]:has(> [role=tooltip])').boundingBox())!
    expect(Math.abs(hint.x + hint.width / 2 - (box.x + 330))).toBeLessThan(3)
    expect(hint.y - (box.y + 30)).toBeLessThan(40)
  })

  describe('while it stands', () => {
    test('another name is said at once, and a menu opened by a script takes it away', async () => {
      await open()
      await at('fold').hover()
      await says('Свернуть')
      await page.evaluate('page.isFolded.value = true')
      await says('Развернуть')
      await at('fold').evaluate((button) => {
        button.ariaHasPopup = 'menu'
        button.ariaExpanded = 'true'
      })
      await expect.poll(hints).toEqual([])
    })

    test('a row that is gone takes it along', async () => {
      await open()
      await at('row-1').hover()
      await says('Убрать строку 1')
      await page.evaluate('page.rows.value = []')
      await expect.poll(hints).toEqual([])
    })

    test('a scroll and a press take it away', async () => {
      await open()
      await at('row-1').hover()
      await says('Убрать строку 1')
      await at('rows').evaluate((list) => list.scrollBy(0, 30))
      await expect.poll(hints).not.toEqual(['Убрать строку 1'])
      await away()
      await at('fold').hover()
      await says('Свернуть')
      await at('fold').click()
      await isSilent()
    })
  })

  test('a press before the delay is over: no hint after it', async () => {
    await open()
    await at('plain').hover()
    await page.mouse.down()
    await page.mouse.up()
    await isSilent()
  })

  describe('the keyboard', () => {
    /* Safari steps over buttons with Option. */
    const step = (): Promise<void> => page.keyboard.press(browser.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab')

    test('a step onto an icon says its name, its press does not', async () => {
      await open('/', { isWoken: false })
      await step()
      await says('Удалить заявку')
      await step()
      await says('Свернуть')
      await page.keyboard.press('Enter')
      await isSilent()
    })

    test('a menu that gives the focus back is no reason to speak', async () => {
      await open()
      await at('menu').focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menu').waitFor()
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menu').count()).toBe(0)
      expect(await at('menu').evaluate((button) => button === document.activeElement)).toBe(true)
      await isSilent()
    })
  })

  describe('one Escape closes what is under a tooltip', () => {
    test.each([
      ['in-list', 'Закрепить'],
      ['own-in-list', 'Своя в списке'],
    ])('a list: %s', async (id, words) => {
      await open()
      await at('list').click()
      await at(id).hover()
      await says(words)
      await page.keyboard.press('Escape')
      await expect.poll(() => at(id).count(), { timeout: 600 }).toBe(0)
      await expect.poll(hints).toEqual([])
    })

    test('a tooltip that is going away takes no Escape either', async () => {
      await open()
      await at('list').click()
      await at('own-in-list').hover()
      await says('Своя в списке')
      /* Its way out lasts for the whole test. */
      await page.addStyleTag({
        content: '[data-state=closed]:has(> [role=tooltip]) { animation-duration: 20s !important }',
      })
      await page.mouse.move(600, 850)
      await expect.poll(hints).toEqual([])
      expect(await page.getByRole('tooltip').count()).toBe(1)
      await page.keyboard.press('Escape')
      await expect.poll(() => at('in-list').count(), { timeout: 600 }).toBe(0)
      expect(await page.getByRole('tooltip').count()).toBe(0)
    })

    test('a window', async () => {
      await open()
      await at('window').click()
      await at('in-window').hover()
      await says('Кнопка окна')
      await page.keyboard.press('Escape')
      await expect.poll(() => at('in-window').count(), { timeout: 1_000 }).toBe(0)
    })

    test('and the next tooltip comes as usual', async () => {
      await open()
      await at('own').hover()
      await says('Своя подсказка')
      await page.keyboard.press('Escape')
      await expect.poll(hints).toEqual([])
      await at('plain').hover()
      await says('Удалить заявку')
      await at('own').hover()
      await says('Своя подсказка')
    })
  })

  test('the code comes with the first move of the mouse, and a finger never asks for it', async () => {
    await open('/', { isWoken: false, hasTouch: true })
    const before = asked.length
    await at('fold').tap()
    await page.waitForTimeout(300)
    expect(asked.slice(before)).toEqual([])
    /* The icon the mouse has come to rest on has waited for the code. */
    await at('plain').hover()
    await says('Удалить заявку')
    expect(asked.length).toBeGreaterThan(before)
  })

  test('without a connection at the first move it asks again later', async () => {
    await open('/', { isWoken: false })
    await page.clock.install()
    await context.setOffline(true)
    await page.mouse.move(300, 300)
    await page.waitForTimeout(300)
    await context.setOffline(false)
    expect(page.url()).toBe(`${portals[0]!.origin}/`)
    await page.clock.runFor(11_000)
    await page.mouse.move(310, 310)
    await page.waitForLoadState('networkidle')
    await page.clock.resume()
    await at('plain').hover()
    await says('Удалить заявку')
  })

  test('turned off', async () => {
    await open('/', { origin: portals[1]!.origin })
    await at('plain').hover()
    await isSilent()
    await at('own').hover()
    await says('Своя подсказка')
  })
})
