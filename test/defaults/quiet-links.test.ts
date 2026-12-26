import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, type BrowserContext, chromium, type Locator, type Page } from 'playwright-core'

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

/* Scripts are not told the colour of a visited link, so it is read from the screen. Only the whole Chromium keeps a history, the headless shell
   does not, and only a profile of its own has one. */
describe('a visited link', () => {
  let profile: string
  let context: BrowserContext
  let page: Page
  const inside = (): Locator => page.getByTestId('inside')
  beforeAll(async () => {
    profile = await mkdtemp(join(tmpdir(), 'quiet-links-'))
    context = await chromium.launchPersistentContext(profile, { channel: 'chromium' })
    page = context.pages()[0]!
    await page.goto(`${origin}/quiet`)
    await inside().click()
    await page.getByText('страница по ссылке').waitFor()
    await page.goto(`${origin}/quiet`)
    await inside().waitFor()
  }, 60_000)
  afterAll(async () => {
    await context.close()
    await rm(profile, { recursive: true, force: true })
  })

  /** How bright the brightest point of the words is, 0-255. */
  async function brightness(): Promise<number> {
    const box = (await inside().boundingBox())!
    const image = (await page.screenshot({ clip: box })).toString('base64')
    return page.evaluate(async (data) => {
      const picture = new Image()
      picture.src = `data:image/png;base64,${data}`
      await picture.decode()
      const ink = new OffscreenCanvas(picture.width, picture.height).getContext('2d')!
      ink.drawImage(picture, 0, 0)
      const { data: points } = ink.getImageData(0, 0, picture.width, picture.height)
      return points.reduce((most, value, index) => (index % 4 === 0 ? Math.max(most, value) : most), 0)
    }, image)
  }

  const look = async (color: string): Promise<void> => {
    await page.addStyleTag({
      content: `body { background: black !important }
        [data-testid=inside], [data-testid=inside] * { color: rgb(120 120 120); transition: color 1.5s linear }
        [data-testid=inside]:visited, [data-testid=inside]:visited * { color: ${color} }
        [data-testid=inside]:hover, [data-testid=inside]:hover * { color: white }`,
    })
  }

  test('the browser of this test has a history', async () => {
    await look('rgb(200 200 200)')
    await page.waitForTimeout(1700)
    expect(await brightness()).toBeGreaterThan(180)
  })

  test('its words fade from the hover to their own colour and never go dark', async () => {
    await look('rgb(120 120 120)')
    await inside().hover()
    await page.waitForTimeout(1700)
    expect(await brightness()).toBeGreaterThan(240)
    await page.mouse.move(600, 500)
    const seen: number[] = []
    const started = Date.now()
    while (Date.now() - started < 3200) seen.push(await brightness())
    expect(Math.min(...seen)).toBeGreaterThan(105)
    expect(seen[0], 'it fades, it does not jump').toBeGreaterThan(150)
    expect(await inside().getAttribute('href')).toBe('/target')
  })

  test('nor do they at a press', async () => {
    await inside().hover()
    await page.waitForTimeout(1700)
    await page.mouse.down({ button: 'right' })
    const seen = [await brightness(), await brightness()]
    await page.mouse.up({ button: 'right' })
    expect(Math.min(...seen)).toBeGreaterThan(240)
    await page.mouse.move(600, 500)
  })

  test('a key pressed while it is fading finds the address', async () => {
    await inside().focus()
    await inside().hover()
    await page.mouse.move(600, 500)
    expect(await inside().getAttribute('href')).toBeNull()
    await page.keyboard.press('Enter')
    await page.getByText('страница по ссылке').waitFor()
  })
})
