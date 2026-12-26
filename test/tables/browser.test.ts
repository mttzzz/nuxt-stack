import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, Page } from 'playwright-core'
import { z } from 'zod'

import { encodeCursor } from '../../src/lists/cursor.ts'
import { enumArray } from '../../src/lists/filters.ts'
import { parseListQuery } from '../../src/lists/query.ts'
import type { InfiniteRows, ListAddress, Filters } from '../../src/tables/index.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openKit } from '../errors/helpers/page.ts'

/* Scrolling and the address are tested only in a real engine: layout, ResizeObserver, history and reload.
   The server is in memory, but request parsing and the cursor come from `/lists`. */

setDefaultTimeout(60_000)

interface Kit {
  filters: Filters
  address: ListAddress
  rows: InfiniteRows<{ id: number; title: string }>
  router: { push: (to: string) => Promise<unknown>; currentRoute: { value: { fullPath: string; query: unknown } } }
  remount: () => void
}

/* A page global: only code inside `page.evaluate` uses it. */
declare const kit: Kit

const ITEMS = Array.from({ length: 200 }, (_, index) => ({
  id: index + 1,
  title: `запись ${String(index + 1)}`,
  status: index % 2 === 0 ? ('open' as const) : ('done' as const),
}))

const options = {
  sort: { id: true },
  defaultSort: { sortBy: 'id' as const, sortOrder: 'asc' as const },
  filters: z.object({ status: enumArray(['open', 'done']).optional() }),
}

/** Records added by the test: with the usual order they come first. */
let added: typeof ITEMS = []
let failPages = false
const hits: URL[] = []

function list(url: URL): Response {
  hits.push(url)
  const { sortOrder, limit, cursor, search, filters } = parseListQuery(Object.fromEntries(url.searchParams), options)
  if (failPages && cursor !== null) return Response.json({ message: 'Сломалось' }, { status: 500 })
  const matching = [...added, ...ITEMS].filter(
    (item) => (!filters.status || filters.status.includes(item.status)) && item.title.includes(search ?? ''),
  )
  const ordered = sortOrder === 'asc' ? matching : matching.toReversed()
  const from = cursor === null ? 0 : ordered.findIndex((item) => item.id === Number(cursor.t)) + 1
  const data = ordered.slice(from, from + limit)
  const last = data.at(-1)
  return Response.json({
    data,
    totalItems: matching.length,
    nextCursor:
      last && from + limit < ordered.length
        ? encodeCursor({ k: 'id', o: sortOrder, s: last.id, t: String(last.id) })
        : null,
  })
}

async function startServer() {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, 'browser-kit.ts')],
    target: 'browser',
    define: {
      'process.env.NODE_ENV': '"production"',
      __VUE_OPTIONS_API__: 'false',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      'import.meta.server': 'false',
    },
  })
  if (!built.success) throw new AggregateError(built.logs, 'страница не собралась')
  const script = await built.outputs[0]!.text()
  return Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/api/items') return list(url)
      if (url.pathname === '/kit.js') return new Response(script, { headers: { 'content-type': 'text/javascript' } })
      /* `?hidden`: the list is mounted hidden, as in a tab that nobody is looking at. */
      const style = url.searchParams.has('hidden') ? '<style>#app { display: none }</style>' : ''
      return new Response(
        `<!doctype html><meta charset="utf-8">${style}<div id="app"></div><script type="module" src="/kit.js"></script>`,
        { headers: { 'content-type': 'text/html' } },
      )
    },
  })
}

let server: Awaited<ReturnType<typeof startServer>>

beforeAll(async () => {
  server = await startServer()
})
afterAll(() => server.stop(true))
beforeEach(() => {
  added = []
  failPages = false
  hits.length = 0
})

const cursorHits = () => hits.filter((url) => url.searchParams.has('cursor')).length

const rowCount = (page: Page) => page.evaluate(() => kit.rows.rows.value.length)

/** The list has loaded and settled: nothing else is coming. */
async function loaded(page: Page): Promise<void> {
  await page.waitForFunction(() => kit.rows.status.value === 'success' && kit.rows.rows.value.length > 0)
  for (;;) {
    const before = [hits.length, await rowCount(page)]
    await page.waitForTimeout(100)
    if (before[0] === hits.length && before[1] === (await rowCount(page))) return
  }
}

/** How many pixels are left below the list's viewport. */
const below = (page: Page) =>
  page.locator('#box').evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight)

const scrollTo = (page: Page, top: number) =>
  page.locator('#box').evaluate((box, to) => {
    box.scrollTop = to
  }, top)

const resize = (page: Page, height: string) =>
  page.locator('#box').evaluate((box, value) => {
    box.style.height = value
  }, height)

const query = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams)

const state = (page: Page) =>
  page.evaluate(() => ({
    filters: kit.filters.apiFilters.value,
    search: kit.address.search.value,
    order: kit.address.sortOrder.value,
    first: kit.rows.rows.value[0]?.id,
  }))

for (const engine of engines) {
  describe(engine.name, () => {
    let browser: Browser
    beforeAll(async () => {
      browser = await engine.launch()
    })
    afterAll(() => browser.close())

    async function open(path = '/items/1'): Promise<Page> {
      const page = await openKit(browser, new URL(path, server.url).href)
      await loaded(page)
      return page
    }

    describe('конец списка', () => {
      test('a quiet refresh that pushes the last row out asks for it, with nothing left to scroll', async () => {
        const page = await open()
        await resize(page, '5000px')
        await page.waitForFunction(() => kit.rows.rows.value.length === 200)
        await loaded(page)
        added = [{ id: 1001, title: 'новая', status: 'open' }]
        await page.evaluate(() => kit.rows.refreshHead())
        await page.waitForFunction(() => kit.rows.rows.value.length === 201)
        await page.close()
      })

      test('короткий список догружается сам, дальше — по прокрутке и когда окно выросло', async () => {
        const page = await open()
        expect(await rowCount(page), 'две страницы не заполняли окно с запасом').toBe(30)
        expect(await below(page)).toBeGreaterThan(200)

        /* The viewport was stretched without scrolling: there is no scroll event. */
        await resize(page, '900px')
        await page.waitForFunction(() => kit.rows.rows.value.length > 30)
        await loaded(page)
        const grown = await rowCount(page)
        expect(await below(page)).toBeGreaterThan(200)

        await scrollTo(page, 10_000)
        await page.waitForFunction((before) => kit.rows.rows.value.length > before, grown)
        await loaded(page)
        expect(await below(page)).toBeGreaterThan(200)
        await page.close()
      })

      test('после сбоя — ровно один запрос, что бы ни происходило; дальше по `retry()`', async () => {
        const page = await open()
        failPages = true
        await scrollTo(page, 10_000)
        await page.waitForFunction(() => kit.rows.status.value === 'error')
        for (const top of [0, 10_000, 0, 10_000]) {
          await scrollTo(page, top)
        }
        await resize(page, '900px')
        await page.waitForTimeout(300)
        expect(cursorHits()).toBe(3)

        failPages = false
        await page.evaluate(() => kit.rows.retry())
        await loaded(page)
        expect(await rowCount(page)).toBeGreaterThan(30)
        await page.close()
      })

      test('скрытый контейнер не догружает; показали — догрузил', async () => {
        const page = await openKit(browser, new URL('/items/1?hidden', server.url).href)
        await page.waitForFunction(() => kit.rows.status.value === 'success')
        await page.waitForTimeout(300)
        expect(cursorHits()).toBe(0)

        await page.addStyleTag({ content: '#app { display: block }' })
        await page.waitForFunction(() => kit.rows.rows.value.length > 10)
        await page.close()
      })

      test('новый контейнер сам говорит, у верха ли человек', async () => {
        const page = await open()
        await resize(page, '100px')
        await scrollTo(page, 250)
        await page.waitForFunction(() => !kit.rows.nearTop.value)
        await page.evaluate(() => kit.remount())
        await page.waitForFunction(() => kit.rows.nearTop.value)
        await page.close()
      })

      test('прокрутка говорит строкам, у верха ли человек; новая выборка возвращает к началу', async () => {
        const page = await open()
        /* The viewport is shorter than the first page: the browser will not return to the start by itself. */
        await resize(page, '100px')
        await scrollTo(page, 250)
        await page.waitForFunction(() => !kit.rows.nearTop.value)
        await page.evaluate(() => kit.address.setSort('id', 'desc'))
        await page.waitForFunction(() => kit.rows.rows.value[0]?.id === 200)
        await page.waitForFunction(() => document.querySelector('#box')!.scrollTop === 0)
        expect(await page.evaluate(() => kit.rows.nearTop.value)).toBe(true)
        await page.close()
      })

      test('вернулся наверх колесом — новые строки уже там, а не под плашкой', async () => {
        const page = await open()
        await resize(page, '100px')
        await scrollTo(page, 250)
        await page.waitForFunction(() => !kit.rows.nearTop.value)
        added = [-1, 0].map((id) => ({ id, title: `новая ${String(id)}`, status: 'open' as const }))
        await page.evaluate(() => kit.rows.refreshHead())
        expect(await page.evaluate(() => kit.rows.pendingHeadCount.value)).toBe(2)

        await page.locator('#box').hover()
        await page.mouse.wheel(0, -2000)
        await page.waitForFunction(() => kit.rows.pendingHeadCount.value === 0)
        await page.waitForTimeout(300)
        /* The rows were inserted above the ones the person is looking at, or right in front of them: no jump down. */
        await page.mouse.wheel(0, -2000)
        await page.waitForFunction(() => document.querySelector('#box')!.scrollTop === 0)
        const first = await page.locator('#box > div').first().innerText()
        expect(first).toBe('новая -1')
        await page.close()
      })

      test('с конца списка сменили выборку: сначала к началу, потом вопрос о конце — второй страницы не просит', async () => {
        const page = await open()
        /* The first page is enough to fill the viewport with a margin. */
        await page.addStyleTag({ content: '#box > div { height: 60px !important }' })
        await scrollTo(page, 10_000)
        await page.waitForFunction(() => kit.rows.rows.value.length > 30)
        await loaded(page)
        await scrollTo(page, 10_000)
        await loaded(page)
        const before = cursorHits()

        await page.evaluate(() => kit.address.setSort('id', 'desc'))
        await page.waitForFunction(() => kit.rows.rows.value[0]?.id === 200)
        await loaded(page)

        expect(await rowCount(page)).toBe(10)
        expect(cursorHits()).toBe(before)
        await page.close()
      })
    })

    describe('адрес', () => {
      test('there and back: a choice → the address → reload, a link and «Back»; foreign parts of the address stay', async () => {
        const page = await open('/items/1?view=grid#list')
        /* The default sort is not written. */
        expect(query(page)).toEqual({ view: 'grid' })

        await page.evaluate(() => {
          kit.filters.addFilter('status', ['done'])
          kit.address.search.value = '1'
          kit.address.setSort('id', 'desc')
        })
        /* Even ones with «1» in the title, in descending order. */
        await page.waitForFunction(() => kit.rows.rows.value[0]?.id === 198)
        const chosen = { view: 'grid', sortBy: 'id', sortOrder: 'desc', search: '1', status: 'done' }
        expect(query(page)).toEqual(chosen)
        expect(new URL(page.url()).hash).toBe('#list')

        await page.reload()
        await page.waitForFunction(() => 'kit' in window)
        await loaded(page)
        expect(await state(page)).toEqual({ filters: { status: 'done' }, search: '1', order: 'desc', first: 198 })

        await page.evaluate(() => kit.router.push('/items/1?status=open'))
        await page.waitForFunction(() => kit.rows.rows.value[0]?.id === 1)
        expect(await state(page)).toEqual({ filters: { status: 'open' }, search: '', order: 'asc', first: 1 })
        expect(query(page)).toEqual({ status: 'open' })

        await page.goBack()
        await page.waitForFunction(() => kit.rows.rows.value[0]?.id === 198)
        expect(await state(page)).toEqual({ filters: { status: 'done' }, search: '1', order: 'desc', first: 198 })
        expect(query(page)).toEqual(chosen)
        await page.close()
      })

      test('память фильтров — одна на страницу, а не на каждый id', async () => {
        const page = await open()
        await page.evaluate(() => {
          kit.filters.togglePersist(true)
          kit.filters.addFilter('status', ['done'])
        })
        await page.waitForFunction(() => location.search.includes('status=done'))
        /* oxlint-disable-next-line unicorn/no-array-sort -- `toSorted` is removed on the page, as in old browsers */
        expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual([
          'mega-filter-persist:items-id',
          'mega-filter-state:items-id',
        ])
        await page.goto(new URL('/items/2', server.url).href)
        await page.waitForFunction(() => 'kit' in window)
        await loaded(page)
        expect(query(page).status).toBe('done')
        expect(await rowCount(page)).toBeGreaterThan(0)
        await page.close()
      })

      test('уход на другую страницу не пишет в её адрес и не шлёт лишних запросов', async () => {
        const page = await open('/items/1?status=open')
        hits.length = 0
        await page.evaluate(() => kit.router.push('/other?status=done&from=menu'))
        await page.waitForTimeout(300)
        expect(new URL(page.url()).search).toBe('?status=done&from=menu')
        expect(hits).toEqual([])
        await page.close()
      })
    })
  })
}
