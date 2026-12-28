import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, Page } from 'playwright-core'

import { giveRowKey, rowKey } from '../../src/defaults/runtime/row-key.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* A `UTable` that says nothing about the key of a row, in the build of a project: what a person is in the middle of stays with their row. */
setDefaultTimeout(120_000)

interface Row {
  id?: number | string
  code: string
  name: string
  children?: Row[]
}
/* Globals of the page: only code inside `page.evaluate` uses them. */
declare const rows: { value: Row[] }
declare const drag: (from: number, to: number) => void

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/rows'),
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

/* `row 3` is the one the person is busy with. */
const CHANGES = {
  'a row comes above': (page: Page) =>
    page.evaluate(() => void (rows.value = [{ id: 9, code: 'code-row 9', name: 'row 9' }, ...rows.value])),
  'a row above goes': (page: Page) => page.evaluate(() => void (rows.value = rows.value.slice(1))),
  'the rows change places': (page: Page) =>
    page.evaluate(
      () => void (rows.value = [...rows.value.slice(0, 3).toReversed(), ...rows.value.slice(3).toReversed()]),
    ),
}

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.close())

  async function open(query = ''): Promise<void> {
    page = await browser.newPage()
    await page.goto(`${origin}/?${query}`)
    await page.waitForFunction(() => 'drag' in globalThis)
    await page.locator('[data-name]').first().waitFor()
  }
  const names = () => page.locator('[data-name]').allTextContents()
  const keys = () =>
    page.locator('[data-name]').evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).dataset.key))
  /** Until the document shows the list, each row once and in its order. */
  const shown = () =>
    page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-name]')].map(({ textContent }) => textContent).join('|') ===
        rows.value.map(({ name }) => name).join('|'),
      undefined,
      { timeout: 5000 },
    )
  const notes = () =>
    page
      .locator('input[aria-label^=note]')
      .evaluateAll((fields) => fields.map((field) => [field.ariaLabel, (field as HTMLInputElement).value] as const))

  describe.each([
    { kind: 'every row in the document', query: '' },
    { kind: 'virtualized', query: 'virtual' },
    { kind: 'a key of the page', query: 'own' },
  ])('$kind', ({ query }) => {
    test.each(Object.entries(CHANGES))('%s: an open menu acts on its row', async (_, change) => {
      await open(query)
      await page.getByRole('button', { name: 'menu row 3' }).click()
      await page.getByRole('menu').waitFor()
      await change(page)
      await shown()
      await expect(page.locator('[aria-haspopup=menu][aria-expanded=true]').textContent()).resolves.toBe('menu row 3')
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await expect(page.locator('output').textContent()).resolves.toBe('row 3')
    })

    test.each(Object.entries(CHANGES))('%s: what is ticked, opened and typed stays with its row', async (_, change) => {
      await open(query)
      await page.getByRole('checkbox', { name: 'tick row 3' }).click()
      await page.getByRole('button', { name: 'more row 3' }).click()
      await page.getByLabel('note row 3').fill('mine')
      await change(page)
      await shown()
      await expect(page.locator('[role=checkbox][aria-checked=true]').getAttribute('aria-label')).resolves.toBe(
        'tick row 3',
      )
      await expect(page.locator('[data-more]').allTextContents()).resolves.toEqual(['about row 3'])
      expect((await notes()).filter(([, value]) => value !== '')).toEqual([['note row 3', 'mine']])
    })

    /* A row that changes places is taken out of the document for a moment, and the browser takes the focus from it. */
    test.each(Object.entries(CHANGES))('%s: nothing is typed into another row', async (_, change) => {
      await open(query)
      await page.getByLabel('note row 3').click()
      await change(page)
      await shown()
      await page.keyboard.type('mine')
      const typed = (await notes()).filter(([, value]) => value !== '').map(([name]) => name)
      if (change === CHANGES['the rows change places']) expect(['note row 3']).toEqual(expect.arrayContaining(typed))
      else expect(typed).toEqual(['note row 3'])
    })
  })

  test('two rows of one record: both are shown, each once, whatever happens to the list', async () => {
    await open('rows=twins')
    await expect(names()).resolves.toEqual(['one', 'two, first', 'two, second', 'three'])
    await expect(keys()).resolves.toEqual(['1', '2', '2~2', '3'])
    for (const change of [...Object.values(CHANGES), ...Object.values(CHANGES)]) {
      await change(page)
      await shown()
    }
  })

  test('rows without an id are known by their place, and never by the id of another', async () => {
    await open('rows=bare')
    await expect(names()).resolves.toEqual(['bare', 'zero', 'bare too'])
    await expect(keys()).resolves.toEqual(['0', '0~2', '2'])
    await CHANGES['the rows change places'](page)
    await shown()
  })

  test('rows under a row: the same id under two parents, and an opened parent stays opened', async () => {
    await open('rows=nested')
    await page.getByRole('button', { name: 'more b', exact: true }).click()
    await expect(names()).resolves.toEqual(['a', 'b', 'b one', 'b two'])
    await expect(keys()).resolves.toEqual(['a', 'b', 'b.1', 'b.2'])
    await CHANGES['a row comes above'](page)
    await page.waitForFunction(() => document.querySelector('[data-name]')?.textContent === 'row 9')
    await expect(names()).resolves.toEqual(['row 9', 'a', 'b', 'b one', 'b two'])
  })

  test('rows dragged with the mouse stand as the list says, and rows that come later too', async () => {
    await open()
    for (const [from, to] of [
      [0, 1],
      [3, 0],
      [1, 4],
      [2, 1],
      [4, 2],
    ] as const) {
      await page.evaluate(([a, b]) => drag(a, b), [from, to] as const)
      await shown()
      await page.evaluate(
        (id) =>
          void (rows.value = rows.value.toSpliced(2, 1, { id, code: `code-${id}`, name: `row ${id}` }, rows.value[2]!)),
        100 + from * 10 + to,
      )
      await shown()
    }
  })
})

test('the server gives a row the same key', async () => {
  const page = await (await fetch(origin)).text()
  expect([...page.matchAll(/data-key="(?<key>[^"]+)"/gu)].map(({ groups }) => groups?.key)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
  ])
})

test('a key from `app.config.ts` stays, ours is not among what the classes are made of', () => {
  const own = { getRowId: () => 'own' }
  giveRowKey(own)
  expect(own.getRowId()).toBe('own')
  const empty: { getRowId?: typeof rowKey } = {}
  giveRowKey(empty)
  expect(empty.getRowId).toBe(rowKey)
  expect(Object.keys(empty)).toEqual([])
})

test('a key is never given twice, and a list told anew gets the same ones', () => {
  const list = [{ id: 'a' }, { id: 'a~2' }, { id: 'a' }, { id: 'a' }, {}, null, { id: 4 }]
  const keysOf = () => list.map((row, index) => rowKey(row, index))
  expect(new Set(keysOf()).size).toBe(list.length)
  expect(keysOf()).toEqual(keysOf())
})
