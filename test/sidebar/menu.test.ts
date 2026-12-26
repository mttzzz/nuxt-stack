import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The menu of a sidebar, open and collapsed, in a production build. */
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

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  const sidebar = (): Locator => page.getByTestId('ours')

  async function open(path = '/menu'): Promise<void> {
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    page = await context.newPage()
    await page.goto(`${origin}${path}`)
    await sidebar().getByRole('button', { name: 'Свернуть меню' }).waitFor()
  }
  /* The list beside the icon of a collapsed group. */
  const popover = (): Locator => page.getByRole('dialog')
  const link = (name: string): Locator => sidebar().locator('[data-slot=link]').filter({ hasText: name })
  /* The words of the list from top to bottom, titles and pages alike. */
  const listed = (): Promise<string[]> => popover().locator('[data-slot=linkLabel]').allInnerTexts()

  async function until(read: () => Promise<unknown>, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 80 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }

  /* The pointer is moved away after each: the button it was on has moved, and a tooltip would open under it. */
  async function toggle(name: 'Свернуть меню' | 'Развернуть меню', width: number): Promise<void> {
    await sidebar().getByRole('button', { name }).click()
    await page.mouse.move(700, 500)
    await until(async () => (await sidebar().boundingBox())!.width > 64, width > 64)
  }
  const collapse = (): Promise<void> => toggle('Свернуть меню', 64)
  const expand = (): Promise<void> => toggle('Развернуть меню', 240)

  async function openGroup(name: string): Promise<void> {
    await link(name).click()
    await popover().locator('[data-slot=link]').first().waitFor()
  }
  /* The list fades out: the next one must not be read along with it. */
  async function close(): Promise<void> {
    await page.keyboard.press('Escape')
    await until(() => popover().count(), 0)
  }

  test('a collapsed group lists every level in the order of its items, each under its name', async () => {
    await open()
    await collapse()
    await openGroup('Проекты')
    expect(await listed()).toEqual([
      'Проекты',
      'Все проекты',
      'Консалтинг',
      'Договоры',
      'Консалтинг › Шаблоны',
      'Письма',
      'Консалтинг',
      'Акты',
      'Проекты',
      'Архив',
    ])
    expect(await popover().locator('[data-slot=separator]').count()).toBe(4)
    expect(await popover().getByRole('link', { name: 'Архив' }).innerText()).toContain('3')

    await close()
    await openGroup('Справочники')
    /* A group with a page of its own heads its section with the link to it. */
    expect(await listed()).toEqual(['Справочники', 'Пути', 'Пути', 'Реки', 'Справочники', 'Страны', 'На сайт'])
    await popover().getByRole('link', { name: 'Пути' }).click()
    await until(async () => new URL(page.url()).pathname, '/menu/ways')
  })

  test('a group of nothing but groups: its name over the first of them, no empty section; «9+» is a number too', async () => {
    await open('/menu?nested=1')
    await collapse()
    expect(await link('Словари').locator('[data-slot=base]').count()).toBe(1)
    await openGroup('Словари')
    expect(await listed()).toEqual(['Словари', 'Цвета', 'Краски', 'Размеры', 'Обувь'])
    expect(await popover().locator('[data-slot=separator]').count()).toBe(1)
  })

  test('a page chosen closes the list, and the handler of the project is still called', async () => {
    await open()
    await collapse()
    await openGroup('Проекты')
    await popover().getByRole('link', { name: 'Письма' }).click()
    await until(() => popover().count(), 0)
    expect(new URL(page.url()).pathname).toBe('/menu/letters')
    expect(await page.getByTestId('chosen').innerText()).toBe('Письма')
  })

  test('the keyboard opens a collapsed group and reaches every page, and the list has the name of the group', async () => {
    await open()
    await collapse()
    await link('Проекты').press('Enter')
    await popover().getByRole('navigation', { name: 'Проекты' }).waitFor()
    const focused = () =>
      popover().evaluate((list) => (list.contains(document.activeElement) ? document.activeElement!.textContent : ''))
    const reached: string[] = []
    for (let step = 0; step < 6; step += 1) {
      reached.push((await focused()).trim().replace(/\d+$/u, ''))
      await page.keyboard.press('Tab')
    }
    expect(reached).toEqual(['Все проекты', 'Договоры', 'Письма', 'Акты', 'Архив', 'Все проекты'])
    /* The last of those Tabs has brought the focus to «Договоры». */
    await page.keyboard.press('Enter')
    await until(async () => new URL(page.url()).pathname, '/menu/contracts')
    await until(() => popover().count(), 0)
  })

  test('the collapsed group of the open page is marked, and the project passes nothing for that', async () => {
    await open()
    await collapse()
    const marked = async (path: string): Promise<boolean[]> => {
      await page.goto(`${origin}${path}`)
      await sidebar().getByRole('button', { name: 'Развернуть меню' }).waitFor()
      return Promise.all(
        ['Проекты', 'Справочники', 'Своя'].map(async (name) =>
          ((await link(name).getAttribute('class')) ?? '').split(' ').includes('text-primary'),
        ),
      )
    }
    /* «Своя» is given `active` by the project. */
    expect(await marked('/menu/letters')).toEqual([true, false, true])
    expect(await marked('/menu/projects/7')).toEqual([true, false, true])
    expect(await marked('/menu/rivers')).toEqual([false, true, true])
    /* An `exact` page, and a child that leads to `/`, do not take the pages under them. */
    expect(await marked('/menu/countries/1')).toEqual([false, false, true])
    expect(await marked('/menu')).toEqual([false, false, true])
  })

  test('loaded collapsed, a menu opens with its `defaultOpen` groups, and what was opened by hand stays', async () => {
    await open()
    await collapse()
    await page.reload()
    await sidebar().getByRole('button', { name: 'Развернуть меню' }).waitFor()
    await expand()
    const shown = () => Promise.all(['Все проекты', 'Договоры', 'Страны'].map((name) => link(name).isVisible()))
    await until(shown, [true, false, false])

    await link('Консалтинг').click()
    await link('Справочники').click()
    await until(shown, [true, true, true])
    expect(await page.getByTestId('changes').innerText()).not.toBe('0')

    await collapse()
    await expand()
    await until(shown, [true, true, true])
  })

  test('a list or a tooltip open while the sidebar is expanded by the code of a project goes with the icons', async () => {
    await open()
    await collapse()
    /* What `useDashboard().collapseSidebar` does, a shortcut of a project for one. */
    const expandByCode = (): Promise<unknown> =>
      page.evaluate(() => {
        const root = document.querySelector<HTMLElement & { __vue_app__: { config: { globalProperties: unknown } } }>(
          '#__nuxt',
        )!
        const { $nuxt } = root.__vue_app__.config.globalProperties as {
          $nuxt: { hooks: { callHook: (name: string, collapsed: boolean) => unknown } }
        }
        return $nuxt.hooks.callHook('dashboard:sidebar:collapse', false)
      })
    await openGroup('Проекты')
    await expandByCode()
    await until(() => popover().count(), 0)

    await collapse()
    await link('Заявки').focus()
    await page.getByRole('tooltip').waitFor()
    await expandByCode()
    await until(() => page.getByRole('tooltip').count(), 0)
  })

  test('a badge of a collapsed item is a dot on its icon, and a screen reader still hears the number', async () => {
    await open()
    const dots = () =>
      Promise.all(
        ['Заявки', 'Черновики', 'Проекты', 'Справочники'].map((name) => link(name).locator('[data-slot=base]').count()),
      )
    expect(await dots()).toEqual([0, 0, 0, 0])
    await collapse()
    /* A group has the dot for a number inside it; a zero is nothing to see, and a word («бета») is no count. */
    await until(dots, [1, 0, 1, 0])
    const claims = sidebar().getByRole('link', { name: /^Заявки\s*12$/u })
    expect(await claims.count()).toBe(1)
    const trailing = (await claims.locator('[data-slot=linkTrailing]').boundingBox())!
    expect(trailing.width).toBeLessThanOrEqual(1)
  })

  test('a menu without groups collapses to icons with the same dots', async () => {
    await open('/menu?plain=1')
    await collapse()
    expect(await link('Заявки').locator('[data-slot=base]').count()).toBe(1)
    expect(await sidebar().locator('[data-slot=separator]').count()).toBe(1)
    await link('Заявки').click()
    await until(async () => new URL(page.url()).pathname, '/menu/claims')
    expect(await popover().count()).toBe(0)
  })

  test('the list of the project wins, and the other groups keep this one', async () => {
    await open('/menu?own=1')
    await collapse()
    await link('Проекты').click()
    await popover().getByText('своё: Проекты').waitFor()
    expect(await popover().getByRole('link').count()).toBe(0)
    await close()
    /* A group with a `slot` of its own asks for that slot, which the project did not give. */
    await openGroup('Своя')
    expect(await listed()).toEqual(['Своя', 'Настройки'])
  })

  test('the slots of the project draw the pages of the list too', async () => {
    await open('/menu?note=1')
    await collapse()
    await openGroup('Проекты')
    expect(await popover().getByRole('link', { name: 'Договоры' }).innerText()).toContain('новое')
  })

  test('a `labelKey` of the project names the titles of the list', async () => {
    await open('/menu?key=1')
    await collapse()
    await openGroup('Проекты')
    expect((await listed()).slice(0, 4)).toEqual(['Проекты', 'Все проекты', 'Консалтинг', 'Договоры'])
    expect(await popover().getByRole('navigation', { name: 'Проекты' }).count()).toBe(1)
  })
})
