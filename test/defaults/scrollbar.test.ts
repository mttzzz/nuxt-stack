import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, type BrowserContextOptions, chromium, type Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* Thumbs in place of classic scrollbars, in a production build. Playwright hides the bars of a headless Chromium, so without the flag
   taken back these checks would prove nothing. */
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

/** The file of the build that holds this text: scripts only. */
async function chunkWith(text: string): Promise<string> {
  const files = join(dir, '.output/public/_nuxt')
  for (const name of await readdir(files)) {
    if (name.endsWith('.js') && (await Bun.file(join(files, name)).text()).includes(text)) return name
  }
  throw new Error(`no script with ${text}`)
}

type Axis = 'x' | 'y'

let page: Page

async function openIn(browser: Browser, options?: BrowserContextOptions): Promise<void> {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...options })
  await page.goto(`${origin}/scrollbar`)
  await page.getByTestId('box').waitFor()
}

const frames = (): Promise<unknown> =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))

const rectOf = (testid: string): Promise<DOMRect> =>
  page.getByTestId(testid).evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect)

const scrolledTo = (testid: string): Promise<number> =>
  page.getByTestId(testid).evaluate((element) => element.scrollTop)

/** A thumb as a person sees it: where it is, or `null` when it is not drawn or already fading. */
const drawn = (axis: Axis): Promise<DOMRect | null> =>
  page.evaluate((name) => {
    const thumb = document.querySelector<HTMLElement>(`.nuxt-stack-thumb[data-axis=${name}]`)
    if (!thumb || thumb.hidden || getComputedStyle(thumb).opacity !== '1') return null
    return thumb.getBoundingClientRect().toJSON() as DOMRect
  }, axis)

/** Taken off the screen at once, not faded out. */
const isRemoved = (axis: Axis): Promise<boolean> =>
  page.locator(`.nuxt-stack-thumb[data-axis=${axis}]`).evaluate((thumb: HTMLElement) => thumb.hidden === true)

/** What the native bar takes of the width of the box, px. */
const roomOf = (testid: string): Promise<number> =>
  page.getByTestId(testid).evaluate((box: HTMLElement) => {
    const { borderLeftWidth, borderRightWidth } = getComputedStyle(box)
    return box.offsetWidth - box.clientWidth - Number.parseFloat(borderLeftWidth) - Number.parseFloat(borderRightWidth)
  })

async function until<T>(read: () => Promise<T>, isDone: (value: T) => boolean): Promise<T> {
  let value = await read()
  for (let attempt = 0; attempt < 80 && !isDone(value); attempt += 1) {
    await page.waitForTimeout(50)
    value = await read()
  }
  expect(isDone(value)).toBe(true)
  return value
}

/** The pointer goes over the content, then onto the bar at this height of the box. */
async function reach(box: DOMRect, down: number): Promise<void> {
  await page.mouse.move(box.x + 30, box.y + 30)
  await frames()
  await page.mouse.move(box.right - 5, box.y + down)
  await frames()
}

async function dragBy(x: number, y: number, from: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await frames()
  await page.mouse.down()
  await page.mouse.move(from.x + x, from.y + y, { steps: 4 })
  await page.mouse.up()
}

/** The window of the fixture, opened without moving the mouse, once it has stopped growing. */
async function openDialog(): Promise<DOMRect> {
  await page.getByTestId('open').evaluate((button: HTMLElement) => button.click())
  const dialog = page.locator('[role=dialog][data-state=open]')
  await dialog.waitFor()
  await dialog.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))
  return dialog.locator('[data-slot=body]').evaluate((body) => body.getBoundingClientRect().toJSON() as DOMRect)
}

describe('classic scrollbars', () => {
  let browser: Browser
  const open = async (options?: BrowserContextOptions): Promise<void> => {
    await openIn(browser, options)
    /* The code of the thumbs comes with the first move; one of a finger shows no thumb of the page, which a mouse here would. */
    await page.evaluate(() => {
      document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch' }))
    })
    await page.locator('.nuxt-stack-thumb').first().waitFor({ state: 'attached' })
  }
  beforeAll(async () => {
    browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })
  })
  afterAll(() => browser.close())
  afterEach(() => page.close())

  test('the code of the thumbs is not in the first screen; without it the native bars are back', async () => {
    const chunk = await chunkWith('nuxt-stack-thumb')
    const asked: string[] = []
    const count = (): number => asked.filter((url) => url.endsWith(chunk)).length
    for (const wanted of ['mouse', 'keyboard', 'lost'] as const) {
      page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      asked.length = 0
      page.on('request', (request) => asked.push(request.url()))
      if (wanted === 'lost') await page.route(`**/${chunk}`, (route) => route.abort())
      await page.goto(`${origin}/scrollbar`)
      await page.getByTestId('box').waitFor()
      await page.waitForLoadState('networkidle')
      expect(count()).toBe(0)
      expect(await roomOf('box')).toBe(0)

      if (wanted === 'keyboard') await page.getByTestId('box').evaluate((element) => element.scrollBy(0, 100))
      else await page.mouse.move(40, 40)
      if (wanted === 'lost')
        expect(
          await until(
            () => roomOf('box'),
            (room) => room > 0,
          ),
        ).toBeGreaterThan(5)
      else {
        await page.locator('.nuxt-stack-thumb').first().waitFor({ state: 'attached' })
        expect(count()).toBe(1)
        /* One turn of the wheel or one move may be all there is: the event that asked for the code is not lost. */
        if (wanted === 'keyboard') await page.locator('.nuxt-stack-thumb[data-axis=y][data-shown]').waitFor()
      }
      await page.close()
    }
    page = await browser.newPage()
  })

  test('native bars take no room, and nothing moves as content starts or stops overflowing', async () => {
    await open()
    const widths = () =>
      Promise.all(
        ['inner', 'gutter-table'].map((testid) =>
          page.getByTestId(testid).evaluate((element) => element.getBoundingClientRect().width),
        ),
      )
    for (const testid of ['box', 'outer', 'nested', 'cut-child', 'gutter', 'virtual', 'note', 'fleeting']) {
      expect([testid, await roomOf(testid)]).toEqual([testid, 0])
    }
    expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(0)
    /* A place and a native dialog that keep the thin bar. */
    expect(await roomOf('kept')).toBeGreaterThan(5)
    expect(await roomOf('native')).toBeGreaterThan(5)

    const overflowing = await widths()
    await page.getByTestId('shrink').evaluate((button: HTMLElement) => button.click())
    await frames()
    expect(await widths()).toEqual(overflowing)
    expect(overflowing).toEqual([254, 256])
  })

  test('one thumb, on the box under the pointer, gone about a second later', async () => {
    await open()
    const box = await rectOf('box')
    await page.mouse.move(box.x + 40, box.y + 40)
    await frames()
    const thumb = (await drawn('y'))!
    expect(thumb.width).toBe(6)
    expect(box.right - thumb.right).toBeCloseTo(3, 0)
    expect(thumb.y - box.y).toBeCloseTo(3, 0)
    /* The share of the content that is in sight. */
    expect(thumb.height).toBeCloseTo(38, 0)
    expect(await drawn('x')).toBeNull()

    const nested = await rectOf('nested')
    await page.mouse.move(nested.x + 40, nested.y + 40)
    await frames()
    expect((await drawn('y'))!.height).toBeCloseTo(41, 0)
    await page.mouse.move(nested.x + 40, nested.bottom + 40)
    await frames()
    expect((await drawn('y'))!.height).toBeCloseTo(126, 0)

    const moved = performance.now()
    await until(
      () => drawn('y'),
      (value) => value === null,
    )
    expect(performance.now() - moved).toBeGreaterThan(700)
    expect(performance.now() - moved).toBeLessThan(2500)
    expect(await page.locator('.nuxt-stack-thumb[aria-hidden=true]').count()).toBe(2)
  })

  test('a scroll from the keyboard or a script shows it too', async () => {
    await open()
    const box = await rectOf('box')
    await page.getByTestId('box').evaluate((element) => element.scrollBy(0, 100))
    await frames()
    expect((await drawn('y'))!.y - box.y).toBeGreaterThan(20)
  })

  test.each(['hidden', 'kept', 'native'])(
    '%s: a place that hides its bar or keeps it gets no thumb',
    async (testid) => {
      await open()
      const box = await rectOf(testid)
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.getByTestId(testid).evaluate((element) => element.scrollBy(0, 40))
      await frames()
      expect(await scrolledTo(testid)).toBe(40)
      expect(await drawn('y')).toBeNull()
    },
  )

  test('a parent that cuts the box cuts its thumb', async () => {
    await open()
    const cut = await rectOf('cut')
    await page.getByTestId('cut-child').evaluate((element) => {
      element.scrollTop = 204
    })
    await page.mouse.move(cut.x + 30, cut.y + 30)
    await frames()
    const thumb = (await drawn('y'))!
    expect(thumb.bottom).toBeCloseTo(cut.bottom, 0)
    expect(thumb.height).toBeLessThan(40)
  })

  test('a dialog over the box takes its thumb away, a closed dialog and a removed box take their own along', async () => {
    await open()
    const box = await rectOf('box')
    await page.mouse.move(box.x + 40, box.y + 40)
    await frames()
    expect(await drawn('y')).not.toBeNull()
    const body = await openDialog()
    await until(
      () => isRemoved('y'),
      (value) => value,
    )

    await page.mouse.move(body.x + 40, body.y + 120)
    await frames()
    expect(body.right - (await drawn('y'))!.right).toBeCloseTo(2, 0)
    await page.keyboard.press('Escape')
    await until(
      () => isRemoved('y'),
      (value) => value,
    )

    /* Its shade still covers the page while it fades out. */
    await page.locator('[data-slot=overlay]').waitFor({ state: 'detached' })
    const fleeting = await rectOf('fleeting')
    await page.mouse.move(fleeting.x + 40, fleeting.y + 40)
    await frames()
    expect(await drawn('y')).not.toBeNull()
    await page.getByTestId('remove').evaluate((button: HTMLElement) => button.click())
    await until(
      () => isRemoved('y'),
      (value) => value,
    )
  })

  test('the wheel over a thumb scrolls its box', async () => {
    await open()
    await reach(await rectOf('box'), 20)
    await page.mouse.wheel(0, 100)
    await until(
      () => scrolledTo('box'),
      (value) => value > 0,
    )
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })

  test('the thumb drags and the content under it hears nothing; a press beside it goes to the content', async () => {
    await open()
    const box = await rectOf('box')
    const cursor = () => page.getByTestId('inner').evaluate((element) => getComputedStyle(element).cursor)
    expect(await cursor()).toBe('auto')
    await reach(box, 20)
    expect((await drawn('y'))!.width).toBe(8)
    expect(await cursor()).toBe('default')

    await dragBy(0, 50, { x: box.right - 5, y: box.y + 20 })
    const dragged = await scrolledTo('box')
    expect(dragged).toBeCloseTo(208, -1)

    await page.mouse.click(box.right - 5, box.y + 70)
    expect(await page.getByTestId('clicks').innerText(), 'a press on the thumb').toBe('0')
    expect(await page.evaluate(() => String(getSelection()))).toBe('')

    /* A click from the keyboard after a press on the bar is the content's. */
    await page.getByTestId('inner').locator('button').first().press('Enter')
    expect(await page.getByTestId('clicks').innerText()).toBe('1')
    await reach(box, box.height - 6)
    const before = await scrolledTo('box')
    await page.mouse.click(box.right - 5, box.bottom - 6)
    expect(await page.getByTestId('clicks').innerText(), 'a press at the very edge, below the thumb').toBe('2')
    expect(await scrolledTo('box')).toBe(before)
    expect(await cursor()).toBe('auto')
  })

  test('a box that scrolls by itself does not take the bar out of the hand', async () => {
    await open()
    const box = await rectOf('box')
    await reach(box, 20)
    await page.mouse.down()
    await page.getByTestId('outer').evaluate((element) => element.scrollBy(0, 50))
    await frames()
    await page.mouse.move(box.right - 5, box.y + 70)
    await page.mouse.up()
    expect(await scrolledTo('box')).toBeGreaterThan(150)
    expect(await scrolledTo('outer')).toBe(50)
  })

  test('a pointer that leaves the window lets the thumb fade', async () => {
    await open()
    await reach(await rectOf('box'), 20)
    await page.mouse.move(-10, -10)
    await until(
      () => drawn('y'),
      (value) => value === null,
    )
  })

  test('where the native bar cannot be taken away, nothing is done', async () => {
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    /* An engine without the pseudo-element, played by a rule that keeps the bars. */
    await page.addInitScript(() => {
      document.addEventListener('readystatechange', () => {
        const style = document.head.appendChild(document.createElement('style'))
        style.textContent = 'div { scrollbar-width: thin !important }'
      })
    })
    await page.goto(`${origin}/scrollbar`)
    await page.getByTestId('box').waitFor()
    expect(await roomOf('box')).toBeGreaterThan(5)
    expect(
      await page.evaluate(() => [
        document.documentElement.hasAttribute('data-nuxt-stack-scrollbar'),
        document.querySelectorAll('.nuxt-stack-thumb').length,
      ]),
    ).toEqual([false, 0])
  })

  test('a box with smooth scrolling follows the thumb at once', async () => {
    await open()
    const box = await rectOf('smooth')
    await reach(box, 10)
    await page.mouse.down()
    await page.mouse.move(box.right - 5, box.y + 50)
    expect(await scrolledTo('smooth')).toBeGreaterThan(700)
    await page.mouse.up()
  })

  test('in a dialog the thumb drags, and the dialog stays with its focus', async () => {
    await open()
    const body = await openDialog()
    const state = () =>
      page.locator('[role=dialog][data-state=open] [data-slot=body]').evaluate((element) => ({
        scrolled: element.scrollTop,
        focus: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName,
      }))
    const { focus } = await state()
    await page.mouse.move(body.x + 40, body.y + 120)
    await frames()
    await dragBy(0, 60, { x: body.right - 5, y: body.y + 10 })
    expect((await state()).scrolled).toBeGreaterThan(50)
    expect((await state()).focus).toBe(focus)
    await page.waitForTimeout(300)
    expect(await page.locator('[role=dialog][data-state=open]').count()).toBe(1)
  })

  test.each(['список', 'список с поиском'])(
    '%s: the thumb drags the open list, and no item is picked by a press on the bar',
    async (name) => {
      await open()
      await page.getByLabel(name, { exact: true }).click()
      const content = page.locator('[data-slot=content][data-state=open]')
      await content.waitFor()
      await content.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)))
      const list = content.locator('[data-slot=viewport]')
      const box = await list.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect)
      const scrolled = () => list.evaluate((element) => element.scrollTop)
      await reach(box, 12)
      await dragBy(0, 40, { x: box.right - 5, y: box.y + 12 })
      const dragged = await scrolled()
      expect(dragged).toBeGreaterThan(50)
      await page.mouse.click(box.right - 5, box.y + 52)
      expect(await scrolled()).toBe(dragged)
      await page.waitForTimeout(300)
      expect(await content.count()).toBe(1)
      expect(await page.getByTestId('picked').innerText()).toBe('- -')
    },
  )

  test('a table with a sticky header: the thumb runs the whole height, follows rows that arrive, and a gutter reserves nothing', async () => {
    await open()
    const box = await rectOf('virtual')
    const widths = () =>
      page
        .getByTestId('virtual')
        .evaluate((element) => [
          element.querySelector('table')!.getBoundingClientRect().width,
          element.clientWidth,
          (element as HTMLElement).offsetWidth,
        ])
    const before = await widths()
    expect(new Set(before).size).toBe(1)
    await page.mouse.move(box.x + 100, box.y + 100)
    await frames()
    const thumb = (await drawn('y'))!
    expect(thumb.y - box.y).toBeCloseTo(2, 0)

    await page.getByTestId('virtual').evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await until(
      () => drawn('y'),
      (value) => value !== null && value.height < thumb.height * 0.6,
    )
    expect(await widths()).toEqual(before)
  })

  test('a list that grows from its end has the thumb at the bottom', async () => {
    await open()
    const box = await rectOf('chat')
    await page.mouse.move(box.x + 30, box.y + 30)
    await frames()
    const thumb = (await drawn('y'))!
    expect(box.bottom - thumb.bottom).toBeCloseTo(2, 0)
    await dragBy(0, -30, { x: box.right - 5, y: thumb.y + thumb.height / 2 })
    expect(await scrolledTo('chat')).toBeLessThan(-100)
  })

  test('a textarea is still resized by its corner', async () => {
    await open()
    const box = await rectOf('note')
    await reach(box, box.height / 2)
    expect(await drawn('y')).not.toBeNull()
    await dragBy(0, 40, { x: box.right - 4, y: box.bottom - 4 })
    expect((await rectOf('note')).height).toBeGreaterThan(box.height + 20)
  })

  test('the page has its own thumb at the edge of the window, and none while a dialog locks it', async () => {
    await open()
    await page.mouse.move(1000, 750)
    await frames()
    const thumb = (await drawn('y'))!
    expect(1280 - thumb.right).toBeCloseTo(2, 0)
    await page.mouse.wheel(0, 500)
    await until(
      () => drawn('y'),
      (value) => value !== null && value.y > thumb.y + 20,
    )
    await openDialog()
    await until(
      () => isRemoved('y'),
      (value) => value,
    )
  })

  test('tabs that do not fit get a thumb along their bottom, and it drags them', async () => {
    await open()
    const list = page.getByTestId('tabs').getByRole('tablist')
    const box = await list.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect)
    await page.mouse.move(box.x + 30, box.y + box.height / 2)
    await frames()
    const thumb = (await drawn('x'))!
    expect(box.bottom - thumb.bottom).toBeCloseTo(2, 0)
    expect(thumb.height).toBe(6)
    const scrolled = () => list.evaluate((element) => element.scrollLeft)
    const chosen = () => list.getByRole('tab', { selected: true }).innerText()
    await dragBy(50, 0, { x: thumb.x + thumb.width / 2, y: box.bottom - 5 })
    const dragged = await scrolled()
    expect(dragged).toBeGreaterThan(100)
    expect(await chosen()).toBe('Вкладка 1')

    /* Beside the thumb the strip belongs to the tab above it. */
    await frames()
    await page.mouse.click(box.right - 40, box.bottom - 6)
    expect(await chosen()).not.toBe('Вкладка 1')
    expect(await scrolled()).toBeLessThan(dragged + 100)
  })

  test('not printed, no fade with reduced motion, seen with forced colours', async () => {
    await open()
    const box = await rectOf('box')
    const style = () =>
      page.locator('.nuxt-stack-thumb[data-axis=y]').evaluate((thumb) => {
        const text = thumb.parentElement!.appendChild(document.createElement('i'))
        text.style.color = 'CanvasText'
        const { display, transitionDuration, backgroundColor } = getComputedStyle(thumb)
        const isText = backgroundColor === getComputedStyle(text).color
        text.remove()
        return { display, transitionDuration, isText }
      })
    await page.mouse.move(box.x + 40, box.y + 40)
    await until(
      () => drawn('y'),
      (value) => value !== null,
    )
    await until(
      () => drawn('y'),
      (value) => value === null,
    )
    expect((await style()).transitionDuration).toBe('0.3s')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect((await style()).transitionDuration).toBe('0s')
    await page.emulateMedia({ forcedColors: 'active' })
    expect((await style()).isText).toBe(true)
    await page.emulateMedia({ media: 'print' })
    expect((await style()).display).toBe('none')
  })

  test('a page zoomed to 125 %: no native room, and the thumb at the edge of its box', async () => {
    await open({ viewport: { width: 1024, height: 640 }, deviceScaleFactor: 1.25 })
    expect(await roomOf('box')).toBeCloseTo(0, 0)
    const box = await rectOf('box')
    await page.mouse.move(box.x + 40, box.y + 40)
    await frames()
    const thumb = (await drawn('y'))!
    expect(box.right - thumb.right).toBeCloseTo(3, 0)
    expect(thumb.width).toBeCloseTo(6, 0)
  })
})

/* The headless Chromium of Playwright, as it is launched by default, and its WebKit have overlay bars. */
describe.each(engines)('overlay scrollbars, $name', ({ launch }) => {
  let browser: Browser
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.close())

  test('nothing is done: no mark, no thumbs, their code is not asked for', async () => {
    const chunk = await chunkWith('nuxt-stack-thumb')
    const asked: string[] = []
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('request', (request) => asked.push(request.url()))
    await page.goto(`${origin}/scrollbar`)
    await page.getByTestId('box').waitFor()
    const box = await rectOf('box')
    await page.mouse.move(box.x + 40, box.y + 40)
    await page.getByTestId('box').evaluate((element) => element.scrollBy(0, 100))
    await page.waitForTimeout(300)
    expect(asked.filter((url) => url.endsWith(chunk))).toEqual([])
    expect(
      await page.evaluate(() => [
        document.documentElement.hasAttribute('data-nuxt-stack-scrollbar'),
        document.querySelectorAll('.nuxt-stack-thumb').length,
      ]),
    ).toEqual([false, 0])
  })
})
