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
      .locator('[role=tooltip]')
      .evaluateAll((all) =>
        all.filter((one) => !one.closest('[data-state=closed]')).map((one) => one.textContent.trim()),
      )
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
  /** Every tooltip there has been since, a flash of one too. */
  async function watch(): Promise<() => Promise<string[]>> {
    await page.evaluate(() => {
      const seen = new Set<string>()
      Object.assign(globalThis, { seen })
      new MutationObserver(() => {
        for (const { textContent } of document.querySelectorAll('[role=tooltip]')) seen.add(textContent)
      }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })
    return () => page.evaluate('[...seen]')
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
      ['cut-name', 'Анна Кимова-Заречная, № 12'],
      ['cut-lines', 'Позвонить после обеда и спросить о доставке на склад, заказ 15'],
      ['cut-button', 'Открыть карточку клиента № 12'],
      ['locked-icon', 'Выгрузить'],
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

    test.each(['window', 'late-window'])('the cross of a window, over it: %s', async (id) => {
      await open()
      await at('plain').hover()
      await says('Удалить заявку')
      await at(id).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).hover()
      await says('Закрыть')
      /* Nothing is painted over it. The hint lets the mouse through, so the question is asked with that taken away. */
      const isOnTop = await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-slot=content][role=tooltip]')!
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
      const box = await page.locator('[data-slot=content][role=tooltip]').boundingBox()
      expect(box!.width).toBeLessThanOrEqual(256)
      expect(box!.height).toBeGreaterThan(40)
    })
  })

  describe('who is silent', () => {
    test.each([
      'words',
      'hushed',
      'hushed-around',
      'block-hushed',
      'picture',
      'title',
      'link',
      'avatar',
      'switch',
      'checkbox',
      'cover',
      'fits',
      'cut-fits',
      'cut-lines-fit',
      'cut-badge',
      'cut-empty',
    ])('%s', async (id) => {
      await open()
      await at(id).hover({ position: id === 'link' ? { x: 5, y: 8 } : undefined, force: true })
      await isSilent()
    })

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

  test('beside a tooltip of the project it does not even flash', async () => {
    await open('/?delay=0')
    const everSaid = await watch()
    await at('own').hover()
    await says('Своя подсказка')
    await page.waitForTimeout(200)
    expect(await everSaid()).toEqual(['Своя подсказка'])
  })

  test('nor under a finger on a laptop that has a mouse too', async () => {
    await open('/?delay=0', { hasTouch: true })
    const everSaid = await watch()
    await at('words').tap()
    await at('fold').tap()
    /* Chromium says that a button is down while a finger is on the glass; not every engine has to. */
    await at('plain').evaluate((button) => {
      for (const type of ['pointerover', 'pointermove'])
        button.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', bubbles: true }))
    })
    await page.waitForTimeout(200)
    expect(await everSaid()).toEqual([])
  })

  describe('a tooltip of the project that lies over the next button', () => {
    test('is no reason for that one to be silent when the mouse has come to rest on it', async () => {
      await open()
      await at('upper').hover()
      await says('Добавить')
      const [x, y] = await middleOf('lower')
      const isCovered = await at('lower').evaluate(
        (button, point) => !button.contains(document.elementFromPoint(point.x, point.y)),
        { x, y },
      )
      expect(isCovered).toBe(true)
      await page.mouse.move(x, y)
      await says('Сбросить')
    })

    test('a button that the page has moved under a resting mouse is as silent as before', async () => {
      await open()
      const [x, y] = await middleOf('lower')
      await page.mouse.move(x, y + 60)
      await page.evaluate('document.querySelector("main").style.translate = "0 60px"')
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

  test('one at a time with a tooltip the project opens by itself', async () => {
    await open()
    await at('plain').hover()
    await says('Удалить заявку')
    await at('own').evaluate((button) => button.dispatchEvent(new FocusEvent('focus')))
    await says('Своя подсказка')
    /* Called up by the focus, it does not go with the mouse. */
    await at('fold').hover()
    await says('Свернуть')
  })

  test('at the edge of the window it turns to the other side and stays whole', async () => {
    await open()
    await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('[data-testid=long]')!
      button.style.cssText = 'position:fixed;right:2px;bottom:2px;z-index:1'
    })
    await at('long').hover()
    await expect.poll(hints).toHaveLength(1)
    const [hint, button] = [
      await page.locator('[data-slot=content][role=tooltip]').boundingBox(),
      await at('long').boundingBox(),
    ]
    expect(hint!.x + hint!.width).toBeLessThanOrEqual(1200 - 7)
    expect(hint!.y + hint!.height).toBeLessThanOrEqual(button!.y)
  })

  /* The same place and the same look as of a tooltip of the project. */
  test('it is drawn as a UTooltip is', async () => {
    await open()
    const lookOf = async (id: string): Promise<Record<string, unknown>> => {
      await at(id).hover()
      await expect.poll(hints).toHaveLength(1)
      await page.waitForTimeout(200)
      const button = (await at(id).boundingBox())!
      return page
        .locator('[data-slot=content]:is([role=tooltip], :has(> [role=tooltip]))')
        .evaluate((hint, { x, y, width, height }) => {
          const own = hint.getBoundingClientRect()
          const { backgroundColor, color, font, borderRadius, boxShadow, padding } = getComputedStyle(hint)
          return {
            styles: { backgroundColor, color, font, borderRadius, boxShadow, padding },
            height: own.height,
            below: Math.round(own.top - y - height),
            aside: Math.abs(Math.round(own.left + own.width / 2 - x - width / 2)) <= 1,
          }
        }, button)
    }
    const theirs = await lookOf('own')
    await away()
    await expect.poll(hints).toEqual([])
    expect(await lookOf('fold')).toEqual(theirs)
  })

  test('a large block has its hint at the mouse, an icon under itself', async () => {
    await open()
    const box = (await at('block').boundingBox())!
    await page.mouse.move(box.x + 330, box.y + 30)
    await says('Занято с 10 до 12')
    const hint = (await page.locator('[data-slot=content][role=tooltip]').boundingBox())!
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
      /* So little that the mouse is still on the icon. */
      await at('rows').evaluate((list) => list.scrollBy(0, 6))
      await expect.poll(hints).toEqual([])
      await away()
      await at('fold').hover()
      await says('Свернуть')
      await at('fold').click()
      await isSilent()
    })
  })

  test('a list that comes to rest under the mouse takes no hint away that is still waited for', async () => {
    await open('/?delay=400')
    await at('row-1').hover()
    await at('rows').evaluate((list) => list.scrollBy(0, 6))
    await says('Убрать строку 1')
  })

  test('a press before the delay is over: no hint after it', async () => {
    await open()
    await at('plain').hover()
    await page.mouse.down()
    await page.mouse.up()
    await isSilent()
  })

  test('a name that changes before the delay is over is the one that is said', async () => {
    await open('/?delay=600')
    await at('fold').hover()
    await page.evaluate('page.isFolded.value = true')
    await says('Развернуть')
  })

  test('something dragged over an icon calls nothing up', async () => {
    await open()
    await at('words').hover()
    await page.mouse.down()
    await page.mouse.move(...(await middleOf('plain')), { steps: 5 })
    await isSilent()
    await page.mouse.up()
  })

  /* The hint lies over the next row of icons. */
  test('the mouse goes through the hint to what is under it', async () => {
    await open()
    await at('plain').hover()
    await says('Удалить заявку')
    const isThrough = await page.locator('[data-slot=content][role=tooltip]').evaluate((hint) => {
      const { left, top, width, height } = hint.getBoundingClientRect()
      const under = document.elementFromPoint(left + width / 2, top + height / 2)
      return under !== null && !hint.contains(under)
    })
    expect(isThrough).toBe(true)
  })

  test('words are cut by the width they have now', async () => {
    await open()
    const isCutAt = async (width: number): Promise<boolean> => {
      await at('cut-name').evaluate((name, px) => {
        name.style.width = `${String(px)}px`
      }, width)
      await away()
      await expect.poll(hints).toEqual([])
      await at('cut-name').hover()
      await page.waitForTimeout(450)
      return (await hints()).length === 1
    }
    const whole = await at('cut-name').evaluate((name) => {
      name.style.width = 'max-content'
      return Math.ceil(name.getBoundingClientRect().width)
    })
    expect(await isCutAt(whole)).toBe(false)
    /* So little, and the last letters are three dots already. */
    expect(await isCutAt(whole - 2)).toBe(true)
  })

  describe('a finger', () => {
    const tap = async (id: string): Promise<void> => {
      await at(id).scrollIntoViewIfNeeded()
      /* The page tells of its scroll a frame later. */
      await page.waitForTimeout(50)
      const { x, y, width, height } = (await at(id).boundingBox())!
      await page.touchscreen.tap(x + width / 2, y + height / 2)
    }
    /** On the bare page, wherever it has been scrolled to. */
    const tapElsewhere = async (): Promise<void> => {
      const [x, y] = await page.evaluate(() => {
        for (let top = 3; top < innerHeight; top += 5) {
          for (let left = 3; left < innerWidth; left += 5) {
            if (document.elementFromPoint(left, top)?.matches('main, body, html')) return [left, top] as const
          }
        }
        throw new Error('nothing but elements')
      })
      await page.touchscreen.tap(x, y)
    }
    const openPhone = (options: Parameters<typeof open>[1] = {}): Promise<void> =>
      open('/', { isWoken: false, hasTouch: true, viewport: { width: 390, height: 700 }, ...options })
    const pressed = (): Promise<number> => page.evaluate('page.opened.value')
    /** So that the next tap is not the one that brings the code. */
    const wake = async (): Promise<void> => {
      await tap('state')
      await says('Ждёт оплаты с 3 мая')
    }

    test.each([
      ['state', 'Ждёт оплаты с 3 мая'],
      ['locked', 'Удаляет только владелец'],
      ['locked-aria', 'Сначала проверьте остатки'],
      ['locked-icon', 'Нет права на выгрузку'],
      ['cut-name', 'Анна Кимова-Заречная, № 12'],
      ['cut-lines', 'Позвонить после обеда и спросить о доставке на склад, заказ 15'],
    ])('asks by a tap, the very first one too: %s', async (id, words) => {
      await openPhone()
      await tap(id)
      await says(words)
      /* It stands for as long as it is read, and under one more tap. */
      await page.waitForTimeout(400)
      const hint = await page.locator('[role=tooltip]').elementHandle()
      await tap(id)
      await page.waitForTimeout(100)
      expect(await hint.evaluate((box) => box.isConnected)).toBe(true)
      await tapElsewhere()
      await expect.poll(hints).toEqual([])
      await tap(id)
      await says(words)
    })

    test.each([
      ['works', 1],
      ['row-state', 1],
      ['table-state', 1],
      ['cut-button', 0],
      ['cut-fits', 0],
      ['locked-bare', 0],
      ['plain', 0],
    ])('hears nothing from what does something, nor from a bare icon: %s', async (id, count) => {
      await openPhone()
      await wake()
      const everSaid = await watch()
      await tap(id)
      await page.waitForTimeout(200)
      expect(await hints()).toEqual([])
      expect((await everSaid()).filter((words) => words !== 'Ждёт оплаты с 3 мая')).toEqual([])
      expect(await pressed()).toBe(count)
    })

    test('a locked button in a row that opens says why, and the row stays closed', async () => {
      await openPhone()
      await wake()
      await tap('row-locked')
      await says('Возврат закрыт через 30 дней')
      expect(await pressed()).toBe(0)
      /* The row itself opens as before. */
      await page.touchscreen.tap(60, (await middleOf('press-row'))[1])
      await expect.poll(pressed).toBe(1)
      expect(await hints()).toEqual([])
    })

    test('a scroll takes it away, and it does not come back by itself', async () => {
      await openPhone()
      await wake()
      await page.evaluate('scrollBy(0, 12)')
      await expect.poll(hints).toEqual([])
      await isSilent()
      await tap('state')
      await says('Ждёт оплаты с 3 мая')
    })

    test('a finger that was moving has asked nothing', async () => {
      await openPhone()
      await wake()
      await tapElsewhere()
      await expect.poll(hints).toEqual([])
      await at('state').evaluate((mark) => {
        const { left, top } = mark.getBoundingClientRect()
        const finger = { pointerType: 'touch', isPrimary: true, bubbles: true, clientY: top, clientX: left }
        mark.dispatchEvent(new PointerEvent('pointerdown', finger))
        mark.dispatchEvent(new PointerEvent('pointerup', { ...finger, clientX: left + 15 }))
        /* The second of two that turn or stretch the page. */
        mark.dispatchEvent(new PointerEvent('pointerdown', finger))
        mark.dispatchEvent(new PointerEvent('pointerup', { ...finger, isPrimary: false }))
      })
      await isSilent()
    })

    test('another page takes it away, though the mark stands there too', async () => {
      await openPhone()
      await wake()
      await page.evaluate("void page.router.push('/?page=2')")
      await expect.poll(hints).toEqual([])
    })

    test('inside a window, over it, and read out there', async () => {
      await openPhone()
      await wake()
      await tap('window')
      await page.getByRole('dialog').waitFor()
      await page.waitForTimeout(300)
      await tap('state-in-window')
      await says('Виден только вам')
      const hint = page.locator('[data-slot=content][role=tooltip]')
      expect(await hint.evaluate((box) => box.closest('[aria-hidden=true]'))).toBeNull()
      expect(await hint.evaluate((box) => box.closest<HTMLElement>('[aria-live]')?.ariaLive)).toBe('polite')
      /* The window takes the tap for its own. */
      expect(await page.getByRole('dialog').count()).toBe(1)
    })

    test('what has opened over it while the code was on its way keeps the page to itself', async () => {
      await openPhone()
      let go = (): void => {}
      const isLate = new Promise<void>((done) => {
        go = done
      })
      await page.route('**/*.js', async (route) => {
        await isLate
        await route.continue()
      })
      await tap('state')
      await page.evaluate(() => {
        const cover = document.createElement('div')
        cover.style.cssText = 'position:fixed;inset:0;z-index:9'
        document.body.append(cover)
      })
      go()
      await page.waitForLoadState('networkidle')
      await isSilent()
    })

    test('stays above the keyboard of the phone', async () => {
      await openPhone()
      await wake()
      const top = async (): Promise<number> =>
        (await page.locator('[data-slot=content][role=tooltip]').boundingBox())!.y
      const mark = (await at('state').boundingBox())!
      expect(await top()).toBeGreaterThan(mark.y)
      /* The window is as tall as before, and less of it is seen. */
      await page.evaluate(
        (height) => {
          Object.defineProperty(visualViewport, 'height', { configurable: true, value: height })
          visualViewport!.dispatchEvent(new Event('resize'))
        },
        mark.y + mark.height + 10,
      )
      await expect.poll(top).toBeLessThan(mark.y)
    })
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
      const everSaid = await watch()
      await at('menu').focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menu').waitFor()
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menu').count()).toBe(0)
      expect(await at('menu').evaluate((button) => button === document.activeElement)).toBe(true)
      await isSilent()
      expect(await everSaid()).toEqual([])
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

  test('the code comes with the first move of the mouse, and not with a finger that has asked nothing', async () => {
    await open('/', { isWoken: false, hasTouch: true })
    const before = asked.length
    await at('fold').tap()
    await page.waitForTimeout(300)
    expect(asked.slice(before)).toEqual([])
    /* The icon the mouse has come to rest on has waited for the code. */
    await at('plain').hover()
    await says('Удалить заявку')
    const late = asked.slice(before)
    expect(late).not.toEqual([])
    /* Nor did the browser fetch it beforehand, for a day when it may be needed. */
    expect(asked.slice(0, before).filter((url) => late.includes(url))).toEqual([])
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
