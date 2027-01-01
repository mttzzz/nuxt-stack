import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { type Browser, type BrowserContextOptions, chromium, type Locator, type Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* What a finger presses in a production build of a project that configured nothing for it. */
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

let page: Page

/** Of each: what a press 19 px from its middle to every side misses, and whether a neighbour lies over its own box. */
const missed = (targets: Locator): Promise<string[]> =>
  targets.evaluateAll((elements) =>
    elements.flatMap((element) => {
      element.scrollIntoView({ block: 'center' })
      const { left, right, top, bottom } = element.getBoundingClientRect()
      const [x, y] = [(left + right) / 2, (top + bottom) / 2]
      const isHit = (px: number, py: number) => element.contains(document.elementFromPoint(px, py))
      const name = element.getAttribute('aria-label') ?? element.textContent.trim()
      return [
        ...(isHit(x, y - 19) && isHit(x, y + 19) ? [] : [`${name}: height`]),
        ...(isHit(x - 19, y) && isHit(x + 19, y) ? [] : [`${name}: width`]),
        /* Along the edges, but not at the corners, which are round. */
        ...([0.4, 0.6].every((share) => {
          const [px, py] = [left + (right - left) * share, top + (bottom - top) * share]
          return isHit(px, top + 1) && isHit(px, bottom - 1) && isHit(left + 1, py) && isHit(right - 1, py)
        })
          ? []
          : [`${name}: covered`]),
      ]
    }),
  )
const sizeOf = async (target: Locator): Promise<[width: number, height: number]> => {
  const { width, height } = (await target.boundingBox())!
  return [width, height]
}
const part = (name: string) => page.getByTestId(name)
const buttons = (place: Locator) => place.locator('a:visible, button:visible')

async function open(browser: Browser, options: BrowserContextOptions = {}): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    ...options,
  })
  page = await context.newPage()
  page.setDefaultTimeout(8000)
  await page.goto(`${origin}/finger`)
  await part('list-xl').getByRole('option').first().waitFor()
}

/* The heights of Nuxt UI, by a mouse and where the project or `virtualize` has the word. */
const HEIGHTS = { xs: 24, sm: 28, md: 32, lg: 36, xl: 40 }
async function looksAsBefore(): Promise<void> {
  for (const [size, height] of Object.entries(HEIGHTS))
    expect((await sizeOf(part(`list-${size}`).getByRole('option').first()))[1], size).toBe(height)
  expect((await sizeOf(page.getByRole('tab').first()))[1]).toBe(32)
  expect(await sizeOf(page.getByRole('button', { name: 'Назад' }))).toEqual([24, 24])
  expect(await sizeOf(page.getByRole('button', { name: 'Скачать' }))).toEqual([28, 28])
  expect((await missed(part('switches').getByRole('switch').last())).length).toBeGreaterThan(0)
  /* A press beside a button does nothing. */
  expect(await missed(page.getByRole('button', { name: 'Сегодня' }))).toEqual(['Сегодня: height'])
}

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.context().close())

  const finger = (options: BrowserContextOptions = {}) => open(browser, { hasTouch: true, ...options })
  const settled = (place: Locator) =>
    place.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))

  test('the header and the toolbar: 40 px each, nobody over a neighbour, and the buttons look as before', async () => {
    await finger()
    expect(await buttons(part('header')).count()).toBe(5)
    expect(await missed(buttons(part('header')))).toEqual([])
    expect(await missed(buttons(part('toolbar')))).toEqual([])
    expect(await buttons(part('toolbar-own')).count()).toBe(2)
    expect(await missed(buttons(part('toolbar-own')))).toEqual([])
    expect((await sizeOf(page.getByRole('button', { name: 'Сегодня' })))[1]).toBe(32)
    expect((await sizeOf(page.getByRole('button', { name: 'Скачать' })))[1]).toBe(28)
    /* The picture stays in the middle of a button made wider, beside words hidden on a phone too. */
    for (const width of [390, 820]) {
      await page.setViewportSize({ width, height: 844 })
      const button = page.getByRole('button', { name: 'Скачать' })
      const [own, icon] = [await button.boundingBox(), await button.locator('[data-slot=leadingIcon]').boundingBox()]
      expect(icon!.x + icon!.width / 2, String(width)).toBeCloseTo(own!.x + own!.width / 2, 0)
    }
  })

  test.each(['pill', 'link', 'vertical'])('tabs, %s: the padding of the list is pressed too', async (name) => {
    await finger()
    expect(await missed(part(name).getByRole('tab'))).toEqual([])
    if (name !== 'vertical') expect((await sizeOf(part(name).getByRole('tab').first()))[1]).toBe(32)
  })

  test('switches one under another: 40 px each, and they look as before', async () => {
    await finger()
    const switches = part('switches').getByRole('switch')
    expect(await switches.count()).toBe(5)
    expect(await sizeOf(switches.nth(2))).toEqual([36, 20])
    /* Rows closer than that share the room between them. */
    expect((await missed(switches)).filter((line) => !line.endsWith('height'))).toEqual([])
    expect(await missed(switches.last())).toEqual([])
    const box = (await switches.last().boundingBox())!
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height + 7)
    expect(await switches.last().getAttribute('aria-checked')).toBe('true')
  })

  test('lists of every size, of a select, with a search and of a menu', async () => {
    await finger()
    for (const size of Object.keys(HEIGHTS)) {
      expect(await missed(part(`list-${size}`).getByRole('option')), size).toEqual([])
      expect((await sizeOf(part(`list-${size}`).getByRole('option').first()))[1], size).toBe(40)
    }
    for (const name of ['Простой', 'С поиском']) {
      await page.getByLabel(name, { exact: true }).click()
      const list = page.locator('[data-dismissable-layer][data-state=open]')
      await list.getByRole('option').first().waitFor()
      await settled(list)
      expect(await missed(list.getByRole('option')), name).toEqual([])
      await page.keyboard.press('Escape')
      await list.waitFor({ state: 'detached' })
    }
    await page.getByRole('button', { name: 'Меню', exact: true }).click()
    await page.getByRole('menuitem').first().waitFor()
    await settled(page.getByRole('menu'))
    expect(await missed(page.getByRole('menuitem'))).toEqual([])
  })

  test('rows whose heights are assigned do not run over each other, and the height of the project wins', async () => {
    await finger()
    const rows = part('list-virtual').getByRole('option')
    await rows.first().waitFor()
    expect((await sizeOf(rows.first()))[1]).toBe(32)
    expect((await missed(rows)).filter((line) => line.endsWith('covered'))).toEqual([])
    expect((await sizeOf(part('list-own').getByRole('option').first()))[1]).toBe(24)
  })

  test('the menu of a phone: the entries and those of a group, the cross, the theme', async () => {
    await finger()
    await page.getByRole('button', { name: 'Open sidebar' }).click()
    const menu = page.getByRole('dialog')
    await menu.getByRole('link', { name: 'Валюты' }).waitFor()
    await settled(menu)
    expect(await buttons(menu).count()).toBe(6)
    expect(await missed(buttons(menu))).toEqual([])
  })

  test('the menu of a tablet, open and collapsed', async () => {
    await finger({ viewport: { width: 1180, height: 820 } })
    const menu = part('sidebar')
    expect(await missed(buttons(menu))).toEqual([])
    await menu.getByRole('button', { name: 'Свернуть меню' }).click()
    await menu.getByRole('button', { name: 'Развернуть меню' }).waitFor()
    expect(await buttons(menu).count()).toBe(4)
    expect(await missed(buttons(menu))).toEqual([])
  })

  test('a window: the cross and the buttons of its foot', async () => {
    await finger()
    await page.getByRole('button', { name: 'Окно', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await settled(dialog)
    expect(await missed(buttons(dialog))).toEqual([])
    expect(await sizeOf(dialog.locator('[data-slot=close]'))).toEqual([32, 32])
  })

  test('with a mouse nothing changes', async () => {
    await open(browser)
    await looksAsBefore()
  })
})

/* Bits of Blink: 2 is a finger, 4 a mouse. Playwright itself knows only devices with one of them. */
const BOTH = '--blink-settings=primaryPointerType=4,availablePointerTypes=6,primaryHoverType=2,availableHoverTypes=2'
test('a laptop whose screen can be touched keeps the sizes of a mouse', async () => {
  const browser = await chromium.launch({ args: [BOTH] })
  try {
    await open(browser)
    expect(
      await page.evaluate(() => [matchMedia('(any-pointer: coarse)').matches, matchMedia('(pointer: fine)').matches]),
    ).toEqual([true, true])
    await looksAsBefore()
  } finally {
    await browser.close()
  }
})
