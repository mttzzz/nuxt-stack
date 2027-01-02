import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { call, prepare } from '../../src/test/inspect/page.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The search field in a production build of a project on Nuxt UI. */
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

const HINT = 'Номер заказа, клиент или телефон'
const FINGER: BrowserContextOptions = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true }

/* A project sees the declaration, not the component itself. What `UInput` has of its own is declared by its type. */
test('the declaration names the props of the component', async () => {
  const names = async (file: string, start: string): Promise<string[]> => {
    const text = await Bun.file(join(import.meta.dir, '../../src/search-field', file)).text()
    const block = text.slice(text.indexOf(start), text.indexOf('\n}', text.indexOf(start)))
    return [...block.matchAll(/^ {2}(?<name>\w+\??):/gmu)].map(({ groups }) => groups!.name!)
  }
  const ofInput = new Set(['icon?', 'disabled?', 'ui?'])
  const own = (await names('search-field.vue', '= defineProps<{')).filter((name) => !ofInput.has(name))
  const declared = await names('search-field.d.vue.ts', 'interface SearchFieldProps')
  expect(declared.filter((name) => !name.startsWith('model')).toSorted()).toEqual(own.toSorted())
})

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  async function open(query = '', options: BrowserContextOptions = {}): Promise<void> {
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options })
    page = await context.newPage()
    await page.goto(`${origin}/search?${query}`)
    await page.locator('input').first().waitFor()
  }
  async function until(read: () => Promise<unknown>, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 80 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }
  const field = (place = 'wide'): Locator => page.getByTestId(place).getByRole('searchbox')
  const cross = (place = 'wide'): Locator => page.getByTestId(place).getByRole('button', { name: 'Очистить поиск' })
  const widthOf = (place: Locator): Promise<number> =>
    place.evaluate((element) => element.getBoundingClientRect().width)
  const isFocused = (place: Locator): Promise<boolean> =>
    place.evaluate((element) => element === document.activeElement)
  const overflow = (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  /* What the inspection of the package says of the hints. */
  async function cutHints(): Promise<string[]> {
    await prepare(page)
    const found = await call(page, 'measure', 'open')
    return found.filter(({ rule }) => rule === 'подсказка обрезана').map(({ what }) => what)
  }

  describe('the width', () => {
    test.each(['xs', 'sm', 'md', 'lg', 'xl'])(
      'in a full row the field gives way first, down to its hint and no further: %s',
      async (size) => {
        await open(`row&short&size=${size}`, { viewport: { width: 760, height: 800 } })
        const button = page.getByTestId('row').getByRole('button', { name: 'Сегодня, 1 января' })
        const [wide, whole] = [await widthOf(field('row')), await widthOf(button)]
        expect(wide).toBe(384)

        const seen: [field: number, button: number][] = []
        for (let width = 750; width > 320; width -= 10) {
          await page.setViewportSize({ width, height: 800 })
          expect(await cutHints()).toEqual([])
          if ((await overflow()) > 0) break
          seen.push([await widthOf(field('row')), await widthOf(button)])
        }
        const least = Math.min(...seen.map(([own]) => own))
        expect(least).toBeLessThan(wide)
        /* The neighbour keeps its width while the field still has something to give. */
        for (const [own, neighbour] of seen) if (own > least + 1) expect(neighbour).toBeGreaterThan(whole - 3)
        /* The row has burst only when the neighbour too had nothing more to give: its least width is 7rem. */
        expect(seen.at(-1)![1]).toBeLessThan(112 + 10)
      },
    )

    test('a cross kept hidden in its slot, as the docs had it, cuts the same hint', async () => {
      await open('row&short&old', { viewport: { width: 410, height: 800 } })
      expect(await cutHints()).toHaveLength(1)
    })

    test('a place narrower than the hint does not burst: the hint ends with dots there', async () => {
      await open()
      expect(await widthOf(field('narrow'))).toBe(240)
      expect(await field('narrow').evaluate((element) => getComputedStyle(element).textOverflow)).toBe('ellipsis')
      expect(await cutHints()).toHaveLength(1)
      /* Nothing hidden sticks out of the field: a box that scrolls around it would get a bar. */
      const root = field('narrow').locator('..')
      expect(await root.evaluate((element) => [element.scrollWidth, element.scrollHeight])).toEqual([240, 32])
    })

    test('a least height the project gives its fields is of the field alone: the magnifier stays in its middle', async () => {
      await open('row&short&high')
      const middle = (place: Locator) =>
        place.evaluate((element) => {
          const { top, height } = element.getBoundingClientRect()
          return Math.round(top + height / 2)
        })
      const { height } = (await field('row').boundingBox())!
      expect(height).toBe(56)
      const root = page.getByTestId('row').locator('[data-slot="root"]').first()
      expect((await root.boundingBox())!.height).toBe(height)
      expect(await middle(root.locator('[data-slot="leading"]'))).toBe(await middle(field('row')))
    })

    test('what is typed does not move the field', async () => {
      await open('row&short', { viewport: { width: 420, height: 800 } })
      const before = await widthOf(field('row'))
      await field('row').fill('а')
      expect(await widthOf(field('row'))).toBe(before)
      await field('row').fill('Очень длинный запрос, который не помещается в поле поиска')
      expect(await widthOf(field('row'))).toBe(before)
    })

    test.each(['xs', 'sm', 'md', 'lg', 'xl'])(
      'nor one without a width of its own, and its neighbour: %s',
      async (size) => {
        await open(`row&short&auto&hint=${encodeURIComponent('Имя')}&size=${size}`)
        const places = async () => [
          await field('row').boundingBox(),
          await field('row').locator('..').boundingBox(),
          await page.getByTestId('row').getByRole('button', { name: 'Сегодня, 1 января' }).boundingBox(),
        ]
        const before = await places()
        expect(before[0]!.width).toBeGreaterThan(120)
        await field('row').fill('а')
        await cross('row').waitFor()
        expect(await places()).toEqual(before)
        /* What is typed ends before the cross. */
        const end = await field('row').evaluate(
          (element) =>
            element.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(element).paddingRight),
        )
        expect(end).toBeLessThanOrEqual((await cross('row').boundingBox())!.x + 1)
      },
    )
  })

  describe('the cross', () => {
    test('is there only with text, clears it and leaves the focus in the field', async () => {
      await open()
      const room = () => field().evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingRight))
      expect(await cross().count()).toBe(0)
      expect(await room()).toBe(10)
      await field().fill('Анна')
      expect(await cross().count()).toBe(1)
      expect(await room()).toBe(28)
      await cross().click()
      expect([await field().inputValue(), await page.getByTestId('text').innerText()]).toEqual(['', ''])
      expect(await cross().count()).toBe(0)
      expect(await isFocused(field())).toBe(true)
    })

    test('goes away under the focus of the keyboard, and the field takes it', async () => {
      await open('text=Анна')
      await cross().press('Enter')
      expect(await field().inputValue()).toBe('')
      expect(await isFocused(field())).toBe(true)
    })

    test('is the only one: the browser does not draw its own', async () => {
      await open('text=Анна')
      const input = page.getByTestId('wide').locator('input')
      await input.hover()
      const shot = async () => (await input.screenshot({ animations: 'disabled' })).toString('base64')
      const ours = await shot()
      await input.evaluate((element) => element.setAttribute('type', 'text'))
      expect(await shot()).toBe(ours)
    })

    test('is not there in a field that is switched off', async () => {
      await open('text=Анна&disabled')
      expect(await field().isDisabled()).toBe(true)
      expect(await cross().count()).toBe(0)
    })

    /* WebKit here has no coarse pointer. */
    test.if(engine === 'chromium')('takes the press of a finger 20 px away', async () => {
      await open('text=Анна', FINGER)
      const { x, y, width, height } = (await cross().boundingBox())!
      const [middle, line] = [x + width / 2, y + height / 2]
      const takes = (left: number, top: number) =>
        page.evaluate(
          ([across, along]) =>
            document.elementFromPoint(across!, along!)?.closest('button')?.getAttribute('aria-label') ?? '',
          [left, top],
        )
      for (const [left, top] of [
        [middle - 19, line],
        [middle, line - 19],
        [middle, line + 19],
      ] as const)
        expect(await takes(left, top)).toBe('Очистить поиск')
      expect(await takes(middle - 24, line)).toBe('')
    })
  })

  describe('the keyboard', () => {
    test('Escape clears, and only the next press closes the window', async () => {
      await open()
      await page.getByRole('button', { name: 'Выбрать' }).click()
      const inside = page.getByRole('dialog').getByRole('searchbox', { name: 'Имя клиента' })
      await until(() => isFocused(inside), true)
      await page.keyboard.type('Анна')
      await page.keyboard.press('Escape')
      expect(await inside.inputValue()).toBe('')
      await page.waitForTimeout(400)
      expect(await page.getByRole('dialog').count()).toBe(1)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    })

    /* A Russian keyboard: the same key has another letter. */
    const slash = (key: string, more: { ctrlKey?: boolean } = {}): Promise<void> =>
      page.evaluate(
        (init) =>
          void (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
          ),
        { code: 'Slash', key, ...more },
      )

    test('the key of the slash brings here whatever the layout, and the former text is ready to be typed over', async () => {
      await open('text=Анна')
      await slash('.')
      expect(await isFocused(field())).toBe(true)
      await page.keyboard.type('Ирина')
      expect(await field().inputValue()).toBe('Ирина')
      await field().blur()
      await page.keyboard.press('/')
      expect(await isFocused(field())).toBe(true)
      expect(await field().inputValue()).toBe('Ирина')
    })

    test('not while something is typed elsewhere, not with Ctrl, not out of an open window', async () => {
      await open()
      const note = page.getByRole('textbox', { name: 'Заметка' })
      await note.focus()
      await page.keyboard.press('/')
      expect([await isFocused(note), await note.inputValue()]).toEqual([true, '/'])
      await note.blur()
      await slash('/', { ctrlKey: true })
      expect(await isFocused(field())).toBe(false)

      await page.getByRole('button', { name: 'Выбрать' }).click()
      const inside = page.getByRole('dialog').getByRole('searchbox')
      await until(() => isFocused(inside), true)
      await page.getByRole('dialog').getByRole('button').first().focus()
      await slash('/')
      await until(() => isFocused(inside), true)
    })

    test('not where the page has switched it off', async () => {
      await open('no-slash')
      await slash('/')
      expect(await isFocused(field())).toBe(false)
      expect(await field().getAttribute('aria-keyshortcuts')).toBeNull()
    })
  })

  test('a screen reader hears the hint as the name; without one it is «Поиск»', async () => {
    await open()
    await page.getByTestId('wide').getByRole('searchbox', { name: HINT }).waitFor()
    expect(await page.getByTestId('lazy').getAttribute('aria-label')).toBe('Поиск')
  })

  test('listeners and the element of the field are those of `UInput`', async () => {
    await open()
    await field().fill('Анна')
    await field().press('Enter')
    expect(await page.getByTestId('pressed').innerText()).toBe('Анна')
  })

  test.if(engine === 'chromium')('under a finger nothing takes the focus by itself', async () => {
    await open('', FINGER)
    await page.getByRole('button', { name: 'Выбрать' }).click()
    const inside = page.getByRole('dialog').getByRole('searchbox')
    await inside.waitFor()
    await page.waitForTimeout(400)
    expect(await isFocused(inside)).toBe(false)
  })

  describe('`v-model.lazy`', () => {
    const lazy = (): Locator => page.getByTestId('lazy')
    const sent = (): Promise<string> => page.getByTestId('sent').innerText()

    test('sends on Enter, and no rerender erases what is typed until then', async () => {
      await open()
      await lazy().fill('Анна')
      expect(await sent()).toBe('')
      /* The spinner of an answer: dispatched, as a press would take the focus away. */
      await page.getByRole('button', { name: 'Читать' }).dispatchEvent('click')
      await page.waitForTimeout(100)
      expect(await lazy().inputValue()).toBe('Анна')
      await lazy().press('Enter')
      await until(sent, 'Анна')
      expect(await lazy().locator('..').locator('.animate-spin').count()).toBe(1)
    })

    test('the cross sends the emptiness at once, not what was being typed', async () => {
      await open()
      await page.evaluate(() => {
        const said: string[] = []
        Object.assign(globalThis, { said })
        new MutationObserver(() => said.push(document.querySelector('[data-testid=sent]')!.textContent)).observe(
          document.querySelector('[data-testid=sent]')!,
          { childList: true, characterData: true, subtree: true },
        )
      })
      await lazy().fill('Анна')
      await lazy().press('Enter')
      await until(sent, 'Анна')
      await lazy().pressSequentially(' Ким')
      await page.getByRole('button', { name: 'Очистить поиск' }).click()
      await until(sent, '')
      await lazy().blur()
      await page.waitForTimeout(100)
      expect(await page.evaluate(() => Reflect.get(globalThis, 'said') as string[])).toEqual(['Анна', ''])
    })

    test('a search set from outside is shown', async () => {
      await open()
      await page.getByRole('button', { name: 'Извне' }).click()
      await until(() => lazy().inputValue(), 'извне')
    })
  })
})
