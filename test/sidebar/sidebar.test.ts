import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'
import type { App } from 'vue'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The top of a sidebar and the theme switch in a production build of a project that configured nothing for them. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, '../defaults/fixtures/ui'),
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

const MOON = 'M12 3a6'
const SUN = 'M8 12a4'

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  async function open(path = '/sidebar', options: BrowserContextOptions = {}): Promise<void> {
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light', ...options })
    page = await context.newPage()
    await page.goto(`${origin}${path}`)
    await page.locator('[data-slot=root]').first().waitFor({ state: 'attached' })
  }

  const sidebar = (): Locator => page.getByTestId('ours')
  const themeIn = (place: Locator): Locator => place.getByRole('button', { name: /тема$/u })
  const collapse = (): Locator => sidebar().getByRole('button', { name: /^(?:Свернуть|Развернуть) меню$/u })
  const rect = (place: Locator): Promise<DOMRect> =>
    place.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect)
  const isDark = (): Promise<boolean> => page.evaluate(() => document.documentElement.classList.contains('dark'))
  /* What the theme button says, and the start of the drawing on it. */
  const offered = async (): Promise<[string | null, string]> => {
    const button = themeIn(sidebar())
    const outline = (await button.locator('svg path').getAttribute('d')) ?? ''
    return [await button.getAttribute('aria-label'), outline.slice(0, 7)]
  }

  async function until(read: () => Promise<unknown>, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 80 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }

  async function collapsed(): Promise<void> {
    await collapse().click()
    await until(async () => (await rect(sidebar())).width, 64)
  }

  /* Whether anything in the box sticks out of it sideways. */
  const overflows = (place: Locator): Promise<boolean> =>
    place.evaluate((element) => element.scrollWidth > element.clientWidth)

  test('a click switches the theme, the words and the drawing say what it brings, and it survives a reload', async () => {
    await open()
    expect(await offered()).toEqual(['Тёмная тема', MOON])
    await themeIn(sidebar()).hover()
    await page.getByRole('tooltip', { name: 'Тёмная тема' }).waitFor()

    await themeIn(sidebar()).click()
    await until(isDark, true)
    expect(await offered()).toEqual(['Светлая тема', SUN])
    await page.reload()
    await until(isDark, true)
    expect(await offered()).toEqual(['Светлая тема', SUN])

    await themeIn(sidebar()).click()
    await until(isDark, false)
    await page.reload()
    await until(offered, ['Тёмная тема', MOON])
    expect(await isDark()).toBe(false)
  })

  test('until the first click the default of the project stands, the system one included', async () => {
    await open('/sidebar', { colorScheme: 'dark' })
    await until(offered, ['Светлая тема', SUN])
    expect(await isDark()).toBe(true)
    await page.emulateMedia({ colorScheme: 'light' })
    await until(isDark, false)
    expect(await offered()).toEqual(['Тёмная тема', MOON])
  })

  test('a collapsed menu: every icon has a name and a tooltip, a group opens by a press and from the keyboard', async () => {
    await open()
    await collapsed()
    const link = sidebar().getByRole('link', { name: 'Заявки' })
    expect((await rect(link)).width).toBeLessThanOrEqual(32)
    await link.hover()
    await page.getByRole('tooltip', { name: 'Заявки' }).waitFor()

    const group = sidebar().getByRole('button', { name: 'Справочники' })
    const inside = page.getByRole('link', { name: 'Страны' })
    await group.click()
    await inside.waitFor()
    await page.keyboard.press('Escape')
    await inside.waitFor({ state: 'detached' })
    await group.focus()
    await page.keyboard.press('Enter')
    await inside.waitFor()
    /* The popover takes the focus, and the link in it is reached. */
    await until(() => inside.evaluate((element) => element === document.activeElement), true)
    await page.keyboard.press('Enter')
    await page.waitForURL('**/sidebar?page=countries')
    await inside.waitFor({ state: 'detached' })
  })

  test('a collapsed menu: the list of a group fits a low window and goes away with the page chosen in it', async () => {
    await open('/sidebar', { viewport: { width: 1280, height: 420 } })
    await collapsed()
    await sidebar().getByRole('button', { name: 'Справочники' }).click()
    const last = page.getByRole('link', { name: 'Справочник 24' })
    const list = page.getByRole('dialog')
    await list.waitFor()
    await until(async () => (await rect(list)).bottom <= 420, true)
    await last.scrollIntoViewIfNeeded()
    expect((await rect(last)).bottom).toBeLessThanOrEqual(420)
    await last.click()
    await page.waitForURL('**/sidebar?page=other')
    await list.waitFor({ state: 'detached' })
  })

  test('a logo that is a button stands on one line with the two buttons', async () => {
    await open('/sidebar?logo=button')
    const middles = await Promise.all(
      [sidebar().getByTestId('logo'), themeIn(sidebar()), collapse()].map(async (place) => {
        const { top, bottom } = await rect(place)
        return (top + bottom) / 2
      }),
    )
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(0.5)
  })

  test('a header without a sidebar takes the button too', async () => {
    await open()
    await themeIn(page.locator('[data-slot=right]')).click()
    await until(isDark, true)
  })

  test.each([
    ['the padding of Nuxt UI', ''],
    ['less padding of the project', '&padding=p-2'],
    ['more padding of the project on a wide screen', '&padding=px-2+sm:px-6'],
  ])(
    'collapsed, %s: every icon from the header to the footer stands on one line, the middle, with room for the mark of the open page',
    async (_name, padding) => {
      await open(`/sidebar?menus${padding}`, { viewport: { width: 1920, height: 800 } })
      await collapsed()
      await page.mouse.move(700, 700)
      const middle = () =>
        sidebar().evaluate((element) => {
          const { left } = element.getBoundingClientRect()
          const centre = (part: Element): number => {
            const box = part.getBoundingClientRect()
            return box.left + box.width / 2 - left
          }
          const icons = [...element.querySelectorAll('svg, .iconify')].filter(
            (icon) => icon.getBoundingClientRect().width > 0 && icon.closest('.sr-only') === null,
          )
          return {
            count: icons.length,
            off: icons.map(centre).filter((x) => Math.abs(x - element.clientWidth / 2) > 0.6),
          }
        })
      /* Two buttons of the header, the search, three entries of either menu, and the footer. */
      await until(middle, { count: 10, off: [] })
      const widths = await sidebar()
        .locator('[data-slot=body] [data-slot=link]')
        .evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().width)))
      expect(widths).toEqual(widths.map(() => 31))
      expect(widths).toHaveLength(6)
    },
  )

  test('collapsed: the button that opens the sidebar keeps its height, the theme goes under it, nothing is wider than 4rem', async () => {
    await open()
    const before = await rect(collapse())
    expect(await collapse().getAttribute('aria-label')).toBe('Свернуть меню')
    const row = await Promise.all([rect(sidebar().getByTestId('logo')), rect(themeIn(sidebar())), rect(collapse())])
    expect(row[0].left).toBeLessThan(row[1].left)
    expect(row[1].right).toBeLessThanOrEqual(row[2].left)
    expect(row[1].y).toBe(row[2].y)

    await collapsed()
    const after = await rect(collapse())
    expect(after.y).toBe(before.y)
    expect(await collapse().getAttribute('aria-label')).toBe('Развернуть меню')
    expect(await sidebar().getByTestId('logo').count()).toBe(0)
    const theme = await rect(themeIn(sidebar()))
    expect(theme.top).toBeGreaterThanOrEqual(after.bottom)
    expect(theme.top - after.bottom).toBeLessThanOrEqual(8)

    /* Inside the header, and inside its padding: with the usual one there is less room than a button takes. */
    const header = await sidebar()
      .locator('[data-slot=header]')
      .evaluate((element) => {
        const { left, right, bottom } = element.getBoundingClientRect()
        const { paddingLeft, paddingRight } = getComputedStyle(element)
        return {
          left: left + Number.parseFloat(paddingLeft),
          right: right - Number.parseFloat(paddingRight),
          bottom,
        }
      })
    for (const button of [after, theme]) {
      expect(button.left).toBeGreaterThanOrEqual(header.left)
      expect(button.right).toBeLessThanOrEqual(header.right)
    }
    expect(theme.bottom).toBeLessThanOrEqual(header.bottom)
    expect(await overflows(sidebar())).toBe(false)
    expect((await rect(sidebar().locator('[data-slot=body]'))).top).toBeGreaterThanOrEqual(theme.bottom)

    /* The button has moved from under the pointer, and to WebKit a jump straight onto it again is no entering. */
    await page.mouse.move(600, 400)
    await collapse().hover()
    await page.getByRole('tooltip', { name: 'Развернуть меню' }).waitFor()
    expect(await page.locator('[data-slot=content][data-side=right]').innerText()).toContain('Развернуть меню')

    await collapse().click()
    await until(async () => (await rect(collapse())).x > 64, true)
    expect((await rect(collapse())).y).toBe(before.y)
    expect(await sidebar().getByTestId('logo').count()).toBe(1)
  })

  test('a logo left in a collapsed sidebar does not stick out of it', async () => {
    await open('/sidebar?logo=wide')
    await collapsed()
    expect(await sidebar().getByTestId('logo').count()).toBe(1)
    expect(await overflows(sidebar())).toBe(false)
  })

  const kept = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('dashboard')))

  test('collapsed is remembered after the browser is closed', async () => {
    await open()
    await collapsed()
    await until(async () => (await kept()).map(([, value]) => JSON.parse(value).collapsed), [true])
    expect((await context.cookies()).map(({ name }) => name).filter((name) => name.startsWith('dashboard'))).toEqual([])
    await context.clearCookies()
    await page.reload()
    await until(async () => (await rect(sidebar())).width, 64)
    expect(await collapse().getAttribute('aria-label')).toBe('Развернуть меню')
  })

  const width = async (): Promise<number> => Math.round((await rect(sidebar())).width / 12.8)

  test('a new width of the project reaches those who have been here, and the menu stays collapsed', async () => {
    await open()
    expect(await width()).toBe(15)
    await page.goto(`${origin}/sidebar?size=18`)
    await until(width, 18)
    await collapsed()
    await page.goto(`${origin}/sidebar?size=20`)
    await until(async () => (await rect(sidebar())).width, 64)
    await collapse().click()
    await until(width, 20)
  })

  test('a large tablet held upright begins with icons, until the person opens the menu', async () => {
    /* WebKit here has no coarse pointer: only that half of the question is answered for it. */
    const tablet = async (path?: string) => {
      await open('/sidebar', { viewport: { width: 1032, height: 1376 }, hasTouch: true })
      await context.addInitScript(() => {
        const { matchMedia: real } = globalThis
        globalThis.matchMedia = (query) => real.call(globalThis, query.replace('(pointer: coarse)', '(min-width: 1px)'))
      })
      await page.evaluate(() => localStorage.clear())
      await page.goto(`${origin}${path ?? '/sidebar'}`)
    }
    const wide = () => page.setViewportSize({ width: 1376, height: 1032 })
    const upright = () => page.setViewportSize({ width: 1032, height: 1376 })
    const size = async () => (await rect(sidebar())).width

    await tablet()
    await until(size, 64)
    await page.reload()
    await until(size, 64)
    /* On its side there is room for the words: the choice was the tablet's, not the person's. */
    await wide()
    await page.reload()
    await until(async () => (await size()) > 150, true)
    await upright()
    await page.reload()
    await until(size, 64)

    /* Opened by hand it stays open, and closed by hand it stays closed on its side too. */
    await collapse().click()
    await until(async () => (await size()) > 150, true)
    await page.reload()
    await page.waitForTimeout(300)
    expect(await size()).toBeGreaterThan(150)
    await collapsed()
    await wide()
    await page.reload()
    await page.waitForTimeout(300)
    expect(await size()).toBe(64)
    await context.close()

    /* A small one has a drawer, a computer the words. */
    await open('/sidebar', { viewport: { width: 1032, height: 1376 } })
    expect(await size()).toBeGreaterThan(150)
  })

  test('a width the person has pulled out stays, until the project gives another', async () => {
    await open('/sidebar?resizable=1')
    const handle = await rect(page.locator('[data-slot=handle]').first())
    await page.mouse.move(handle.x + handle.width / 2, 300)
    await page.mouse.down()
    await page.mouse.move(handle.x + 38, 300, { steps: 4 })
    await page.mouse.up()
    await until(width, 18)
    await page.reload()
    await until(width, 18)
    await page.goto(`${origin}/sidebar?resizable=1&size=16`)
    await until(width, 16)
  })

  test.each(['null', '""', '{}', '[]', 'text', '{"size":900}', '{"size":900,"collapsed":true}'])(
    'what is kept is damaged, %s: the menu has the width of the project',
    async (text) => {
      await open()
      const key = (await kept())[0]![0]
      await page.evaluate(([name, value]) => localStorage.setItem(name, value), [key, text] as const)
      await page.reload()
      await until(async () => (await rect(sidebar())).width, text.includes('true') ? 64 : 192)
    },
  )

  test('a group that asks for the cookie keeps it', async () => {
    await open('/sidebar?storage=cookie')
    await collapsed()
    await until(async () => (await context.cookies()).filter(({ name }) => name.startsWith('dashboard')).length, 1)
    expect(await kept()).toEqual([])
  })

  test('a sidebar that cannot collapse stores nothing', async () => {
    await open('/shell')
    await page.getByText('низ меню').waitFor()
    expect(await kept()).toEqual([])
    expect((await context.cookies()).filter(({ name }) => name.startsWith('dashboard'))).toEqual([])
  })

  test('on a phone the menu has the logo and the theme beside its toggle, and no collapse button', async () => {
    await open('/sidebar', { viewport: { width: 390, height: 844 } })
    await page.getByRole('button', { name: 'Open sidebar' }).click()
    const menu = page.getByRole('dialog')
    await menu.getByTestId('logo').waitFor()
    await menu.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))
    const [toggle, logo, theme] = await Promise.all([
      rect(menu.getByRole('button', { name: 'Close sidebar' })),
      rect(menu.getByTestId('logo')),
      rect(themeIn(menu)),
    ])
    expect(toggle.right).toBeLessThanOrEqual(logo.left)
    expect(logo.right).toBeLessThanOrEqual(theme.left)
    expect(theme.y).toBe(toggle.y)
    expect(await menu.getByRole('button', { name: /меню$/u }).count()).toBe(0)
    await themeIn(menu).click()
    await until(isDark, true)
    expect(await menu.getByTestId('logo').isVisible()).toBe(true)
  })

  test('on a phone a link to the page already open closes the menu; a page that writes its address again does not', async () => {
    await open('/sidebar', { viewport: { width: 390, height: 844 } })
    const menu = page.getByRole('dialog')
    const openMenu = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Open sidebar' }).click()
      await menu.getByTestId('logo').waitFor()
      await menu.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))
    }
    for (const _time of [1, 2]) {
      await openMenu()
      await menu.getByRole('link', { name: 'Заявки' }).click()
      await menu.waitFor({ state: 'detached' })
      await page.waitForTimeout(300)
      expect(await menu.count()).toBe(0)
    }

    await openMenu()
    await page.evaluate(async () => {
      const app = (document.querySelector('#__nuxt') as unknown as { __vue_app__: App }).__vue_app__
      const router = app.config.globalProperties.$router as {
        currentRoute: { value: { fullPath: string } }
        replace: (to: string) => Promise<unknown>
      }
      await router.replace(router.currentRoute.value.fullPath)
    })
    await page.waitForTimeout(500)
    expect(await menu.count()).toBe(1)
    /* Another page: Nuxt UI closes the menu itself, and it is not opened again. */
    await menu.getByRole('button', { name: 'Справочники' }).click()
    await menu.getByRole('link', { name: 'Страны' }).click()
    await menu.waitFor({ state: 'detached' })
    await page.waitForTimeout(300)
    expect(await menu.count()).toBe(0)
  })

  test('on a phone a project that closes the menu itself does not get it back', async () => {
    await open('/sidebar?closes=', { viewport: { width: 390, height: 844 } })
    await page.getByRole('button', { name: 'Open sidebar' }).click()
    const menu = page.getByRole('dialog')
    await menu.getByRole('link', { name: 'Заявки' }).click()
    await menu.waitFor({ state: 'detached' })
    await page.waitForTimeout(500)
    expect(await menu.count()).toBe(0)
  })

  test('a neighbour sidebar without the component stays as Nuxt UI draws it', async () => {
    await open('/sidebar?neighbour=1')
    const header = () =>
      page
        .getByTestId('neighbour')
        .locator('[data-slot=header]')
        .evaluate((element) => {
          const { height, paddingLeft, flexDirection } = getComputedStyle(element)
          return [height, paddingLeft, flexDirection]
        })
    expect(await header()).toEqual(['64px', '16px', 'row'])
    await collapsed()
    await until(async () => (await rect(page.getByTestId('neighbour'))).width, 64)
    expect(await header()).toEqual(['64px', '16px', 'row'])
  })
})
