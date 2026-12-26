import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* A browser writes the address of the link under the mouse over the corner of the page, and only for a link that has one. */
setDefaultTimeout(60_000)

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
}, 120_000)

afterAll(async () => {
  server.kill()
  await server.exited
  await removeFixture(dir)
})

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  const inside = (): Locator => page.getByTestId('inside')
  async function open(hasTouch = false): Promise<void> {
    context = await browser.newContext({ hasTouch })
    page = await context.newPage()
    await page.goto(`${origin}/quiet`)
    await inside().waitFor()
  }
  const outside = (): Locator => page.getByTestId('outside')
  const own = (): Locator => page.getByTestId('own')
  const attributes = (link: Locator): Promise<Record<string, string>> =>
    link.evaluate((element) =>
      Object.fromEntries(
        ['href', 'role', 'tabindex'].flatMap((name) => {
          const value = element.getAttribute(name)
          return value === null ? [] : [[name, value]]
        }),
      ),
    )
  const cursor = (link: Locator): Promise<string> => link.evaluate((element) => getComputedStyle(element).cursor)
  const place = (): string => new URL(page.url()).pathname

  test('under the mouse a link of the portal has no address, and gets it back when the mouse goes', async () => {
    await open()
    const before = await attributes(inside())
    expect(before).toEqual({ href: '/target' })
    await inside().hover()
    expect(await attributes(inside())).toEqual({ role: 'link', tabindex: '0' })
    expect(await cursor(inside())).toBe('pointer')
    await page.getByRole('link', { name: 'внутри портала' }).waitFor()
    /* From one part of it to another it is the same link. */
    await page.getByTestId('part').hover()
    expect(await attributes(inside())).not.toHaveProperty('href')

    await own().hover()
    expect(await attributes(inside())).toEqual(before)
    expect(await attributes(own())).toEqual({ role: 'menuitem', tabindex: '-1' })
    expect(await cursor(own())).toBe('help')
    await page.mouse.move(600, 500)
    expect(await attributes(own())).toEqual({ href: '/target', role: 'menuitem', tabindex: '-1' })
    expect(await page.locator('[data-nuxt-stack-quiet]').count()).toBe(0)
  })

  test('a link to another site keeps its address', async () => {
    await open()
    await outside().hover()
    expect(await attributes(outside())).toEqual({ href: 'https://example.com/there' })
  })

  test('a finger changes nothing', async () => {
    await open(true)
    await own().evaluate((link) => {
      const seen = new MutationObserver(() => Object.assign(globalThis, { touched: true }))
      seen.observe(link, { attributes: true })
    })
    await own().tap()
    expect(await own().innerText()).toBe('со своей ролью 1')
    expect(await page.evaluate(() => Reflect.get(globalThis, 'touched'))).toBeUndefined()
  })

  test('the context menu and dragging find an ordinary link', async () => {
    await open()
    await page.evaluate(() => {
      const seen: string[] = []
      Object.assign(globalThis, { seen })
      for (const type of ['contextmenu', 'dragstart'])
        document.addEventListener(type, ({ target }) => {
          seen.push(`${type} ${(target as Element).closest('a')?.getAttribute('href') ?? 'none'}`)
        })
    })
    await inside().hover()
    await inside().click({ button: 'right' })
    await page.mouse.move(600, 500)
    await inside().dragTo(outside())
    expect(await page.evaluate(() => Reflect.get(globalThis, 'seen'))).toEqual([
      'contextmenu /target',
      'dragstart /target',
    ])
  })

  test('a click with the key of a new tab opens one, a plain one goes to the page', async () => {
    await open()
    await inside().hover()
    const tab = context.waitForEvent('page')
    await inside().click({ modifiers: ['ControlOrMeta'] })
    expect(new URL((await tab).url() || origin).origin).toBe(origin)
    expect(place()).toBe('/quiet')

    await inside().click()
    await page.getByText('страница по ссылке').waitFor()
    expect(place()).toBe('/target')
  })

  test('the keyboard goes on under a resting mouse: the focus stays, Enter opens', async () => {
    await open()
    await inside().focus()
    await inside().hover()
    await page.waitForTimeout(100)
    expect(await inside().evaluate((element) => element === document.activeElement)).toBe(true)
    await page.keyboard.press('Enter')
    await page.getByText('страница по ссылке').waitFor()
  })

  test('an address changed under the mouse is the one that stays', async () => {
    await open()
    await inside().hover()
    await page.getByRole('button', { name: 'сменить адрес' }).focus()
    await page.waitForFunction(() => document.querySelector('[data-testid=inside]')?.getAttribute('href') === '/links')
    await page.mouse.move(600, 500)
    expect(await attributes(inside())).toEqual({ href: '/links' })
  })

  test('the mouse has left the window', async () => {
    await open()
    await inside().hover()
    await inside().dispatchEvent('pointerout', { relatedTarget: null, bubbles: true, pointerType: 'mouse' })
    expect(await attributes(inside())).toEqual({ href: '/target' })
  })
})
