import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, type BrowserContextOptions, chromium, type Page } from 'playwright-core'

import { call, prepare } from '../../src/test/inspect/page.ts'
import { photographer } from '../../src/test/inspect/pictures.ts'
import { CORRECT, DEFECTS } from './stand/look.ts'
import { startStand } from './stand/server.ts'

/* A single look at a page: each defect is named by its own rule, and on correct pages the rules are silent. */
setDefaultTimeout(60_000)

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 800 } }

const stand = startStand()
let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch()
})
afterAll(async () => {
  await browser.close()
  await stand.stop()
})

async function open(path: string, device: BrowserContextOptions): Promise<Page> {
  const page = await browser.newPage(device)
  await page.goto(`${stand.origin}${path}`)
  await prepare(page)
  return page
}

async function look(path: string, device = PHONE) {
  const page = await open(path, device)
  const found = await call(page, 'measure', 'open')
  await page.close()
  return found
}

describe('поломки', () => {
  test.each(Object.entries(DEFECTS))('%s', async (path, { rule }) => {
    const found = await look(path)
    expect(found.map((finding) => finding.rule)).toContain(rule)
  })
})

test('one cause for the same cell of every row, whatever words of the data its id holds; another cell is another cause', async () => {
  const kinds = async (rows: string) => {
    const page = await browser.newPage(PHONE)
    await page.setContent(`<body><table><tbody>${rows}</tbody></table>`)
    await prepare(page)
    const found = await call(page, 'measure', 'open')
    await page.close()
    return new Set(found.flatMap(({ rule, kind }) => (rule === 'сырой id' ? [kind] : [])))
  }
  const cell = (id: string) => `<td data-testid="${id}">3f2504e0-4f89-41d3-9a0c-0305e82c3301</td>`
  const row = (...ids: string[]) => `<tr>${ids.map(cell).join('')}</tr>`

  expect(
    await kinds(row('note-edit-refusal', 'note-delete-refusal') + row('note-edit-call', 'note-delete-call')),
  ).toEqual(new Set(['td[note-edit-*]', 'td[note-delete-*]']))
  expect(await kinds(row('note-edit') + row('note-edit'))).toEqual(new Set(['td[note-edit]']))
  /* Only one row has it, and it says nothing of the data. */
  expect(await kinds(row('note-edit', 'note-late') + row('note-edit'))).toEqual(
    new Set(['td[note-edit]', 'td[note-late]']),
  )
})

test('with languages the fault is a text of the server without a mark, not English', async () => {
  const page = await browser.newPage(PHONE)
  await page.setContent(`<body>
    <p role="alert">The truck is taken until Friday</p>
    <p role="alert">Couldn’t save: relation "orders" does not exist</p>
    <p role="alert">Invalid input: expected string</p>`)
  await prepare(page)
  const found = async () =>
    (await call(page, 'measure', 'open', ['relation "orders" does not exist'])).flatMap(({ rule, what }) =>
      /не по-русски|без метки/u.test(rule) ? [`${rule}: ${what}`] : [],
    )
  expect(await found()).toHaveLength(3)
  await page.evaluate(() => Object.assign(globalThis, { useNuxtApp: () => ({ $i18n: { locale: 'en' } }) }))
  expect(await found()).toEqual([
    'текст сервера без метки: Couldn’t save: relation "orders" does not exist',
    'текст сервера без метки: Invalid input: expected string',
  ])
  expect(await call(page, 'plants')).not.toContain('ошибка не по-русски')
  await page.close()
})

test('a dark background under a photo is not a foreign theme, without the photo it is', async () => {
  const page = await browser.newPage(DESK)
  const tile = (inside: string) => `<div style="width:600px;height:400px;background:#111;margin:20px">${inside}</div>`
  await page.setContent(
    `<html class="light"><body>${tile('')}${tile('<canvas style="width:600px;height:390px"></canvas>')}`,
  )
  await prepare(page)
  const found = await call(page, 'measure', 'open')
  await page.close()
  expect(found.filter(({ rule }) => rule === 'чужая тема')).toHaveLength(1)
})

test('a read is silent on purpose when everyone who shows it has marked it so', async () => {
  /* On the stand: a request of a page is an address relative to it. */
  const page = await open('/ok-clip', DESK)
  /* The cache of vue-query, as far as the mark and the address of a failed request go. */
  await page.evaluate(() => {
    type Observer = [isMarked: boolean, enabled?: boolean]
    const query = (state: object, ...observers: Observer[]) => ({
      state,
      observers: observers.map(([isMarked, enabled]) => ({
        options: { enabled, meta: isMarked ? { ownFailure: true } : undefined },
      })),
    })
    const failed = (request: string) => ({ error: { request }, fetchFailureReason: null })
    const queries = [
      query(failed('/api/counts'), [true]),
      query({ error: null, fetchFailureReason: { request: '/api/retried?page=2' } }, [true]),
      query(failed('/api/idle'), [true], [false, false]),
      query(failed('/api/shared'), [true], [false]),
      query(failed('/api/plain'), [false]),
      query({ error: new Error('wrapped by the project'), fetchFailureReason: null }, [true]),
    ]
    Object.assign(globalThis, {
      useNuxtApp: () => ({
        vueApp: { _context: { provides: { VUE_QUERY_CLIENT: { getQueryCache: () => ({ getAll: () => queries }) } } } },
      }),
    })
  })
  const silent = await call(page, 'silentReads')
  await page.close()
  expect(silent).toEqual(['/api/counts', '/api/retried', '/api/idle'])
})

test('a read on the screen that names neither tables nor a reason is told of, where there are live messages', async () => {
  const page = await open('/ok-clip', DESK)
  await page.evaluate(() => {
    const query = (key: string, live?: unknown, enabled = true) => ({
      queryKey: [key, { page: 1 }, 'list'],
      state: {},
      observers: [{ options: { enabled, meta: { live } } }],
    })
    const queries = [
      query('orders', ['orders']),
      query('countries', 'with a release'),
      query('users'),
      query('off', undefined, false),
    ]
    const client = { getQueryCache: () => ({ getAll: () => queries }) }
    Object.assign(globalThis, {
      client,
      useNuxtApp: () => ({ vueApp: { _context: { provides: { VUE_QUERY_CLIENT: client } } } }),
    })
  })
  expect(await call(page, 'unnamedReads')).toEqual([])
  await page.evaluate(() => Reflect.set(Reflect.get(globalThis, 'client'), Symbol.for('nuxt-stack:live'), true))
  expect(await call(page, 'unnamedReads')).toEqual(['users/list'])
  await page.close()
})

test('a block of one colour in both themes is not a foreign theme: only a white or a black one is', async () => {
  const foreign = async (theme: string, colour: string) => {
    const page = await browser.newPage(DESK)
    await page.setContent(
      `<html class="${theme}"><body><main style="width:800px;height:300px;background:${colour}">Предупреждение</main>`,
    )
    await prepare(page)
    const found = await call(page, 'measure', 'open')
    await page.close()
    return found.filter(({ rule }) => rule === 'чужая тема').length
  }
  /* A solid warning, the same yellow in both themes, and a saturated blue. */
  expect([await foreign('dark', '#facc15'), await foreign('light', '#0000ff')]).toEqual([0, 0])
  /* A white block in the dark theme, a slate one in the light: these are the other theme. */
  expect([await foreign('dark', '#f8fafc'), await foreign('light', '#0f172a')]).toEqual([1, 1])
})

/* A portal's big table: ids on rows and on their buttons, an icon in each button. Counted, not timed: a count does not depend on the machine. */
test('a long table is measured in work that grows with its rows, not with their square', async () => {
  const rows = 500
  const page = await browser.newPage(PHONE)
  const button = (id: string) =>
    `<td><button data-testid="${id}" style="width:40px;height:40px"><svg width="16" height="16"></svg>Ок</button></td>`
  await page.setContent(
    `<body><table><tbody>${Array.from(
      { length: rows },
      (_, index) =>
        `<tr data-testid="order-${index}"><td>Заказ</td>${button('order-open')}${button('order-delete')}</tr>`,
    ).join('')}</tbody></table>`,
  )
  await prepare(page)
  await page.evaluate(() => {
    const calls = { ids: 0, contains: 0 }
    const { getAttribute } = Element.prototype
    Element.prototype.getAttribute = function (name) {
      if (name === 'data-testid') calls.ids += 1
      return getAttribute.call(this, name)
    }
    const { contains } = Node.prototype
    Node.prototype.contains = function (other) {
      calls.contains += 1
      return contains.call(this, other)
    }
    Object.assign(globalThis, { calls })
  })
  await call(page, 'measure', 'open')
  const calls = await page.evaluate(() => (globalThis as unknown as { calls: { ids: number; contains: number } }).calls)
  await page.close()
  expect(calls.ids).toBeLessThan(100 * rows)
  expect(calls.contains).toBeLessThan(100 * rows)
})

test('a picture leaves the page as it was, and one that cannot be taken leaves the finding without it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nuxt-stack-pictures-'))
  const page = await open('/below-fold', PHONE)
  const state = () => page.evaluate(() => [scrollY, document.querySelector('button')!.style.cssText])
  const before = await state()
  const [found, again] = [await call(page, 'measure', 'open'), await call(page, 'measure', 'open')]
  await photographer(directory, {})(page, found)
  expect(found.map(({ picture }) => picture)).toEqual([expect.stringMatching(/\.png$/u)])
  expect(await state()).toEqual(before)
  /* No directory can be made under a device. */
  await photographer('/dev/null/pictures', {})(page, again)
  expect(again.map(({ picture }) => picture)).toEqual([undefined])
  expect(await state()).toEqual(before)
  await page.close()
  await rm(directory, { recursive: true, force: true })
})

describe('правильные страницы', () => {
  test.each(
    Object.keys(CORRECT).flatMap((path) => [[path, 'телефон', PHONE] as const, [path, 'компьютер', DESK] as const]),
  )('%s, %s', async (path, _name, device) => {
    expect(await look(path, device)).toEqual([])
  })
})
