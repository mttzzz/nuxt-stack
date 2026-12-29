import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import type { Browser, BrowserContext, Page, Route } from 'playwright-core'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { type Stand, startStand, until } from './client-stand.ts'

/* The table of a list in the build of a portal, from a statement in Postgres to a row on the screen: triggers, the gate, Centrifugo, browsers. */

setDefaultTimeout(60_000)

const claims = pgTable('claims', { id: integer().primaryKey(), title: text().notNull() })
const tables = defineTables({ claims: watch(claims, ['id'], () => ['group/team']) })

let database: TestDatabase
let stand: Stand
beforeAll(async () => {
  database = await openTestDatabase(185)
  await database.client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists claims;
    create table claims (id int primary key, title text not null)`)
  await realtimeSchema({ tables }).run(database.client, () => {})
  stand = await startStand({
    overlay: join(import.meta.dir, 'fixtures/list-app'),
    project: ['drizzle-orm', 'postgres'],
    env: { POSTGRES_URL: database.url },
  })
}, 180_000)
afterAll(async () => {
  await Promise.all([stand?.stop(), database.client.end()])
})

const run = (statement: string) => database.client.unsafe(statement)

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext | undefined
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  beforeEach(async () => {
    await run(`truncate claims; insert into claims select i, 'claim ' || i from generate_series(1, 400) i`)
    /* What this has told is over before the tab is there. */
    await Bun.sleep(1000)
  })
  afterEach(() => context?.close())

  async function open({
    isOn = true,
    hold,
    prepare,
  }: { isOn?: boolean; hold?: (route: Route) => Promise<void>; prepare?: (page: Page) => Promise<void> } = {}) {
    const asked: { params: URLSearchParams; isCaused: boolean }[] = []
    const tab = await stand.openTab(browser, {
      path: '/list?seeded',
      isOn: isOn && hold === undefined,
      async prepare(page) {
        page.on('request', (request) => {
          const { pathname, searchParams } = new URL(request.url())
          if (pathname !== '/api/claims') return
          asked.push({ params: searchParams, isCaused: request.headers()['x-realtime-read'] === '1' })
        })
        await prepare?.(page)
        if (hold) await page.route('**/api/claims*', hold)
      },
    })
    ;({ context } = tab)
    const { page } = tab
    const table = page.getByRole('region', { name: 'Заявки' })
    return { ...tab, asked, table, row: (title: string) => table.getByRole('cell', { name: title, exact: true }) }
  }
  /** Nothing more is asked for. */
  const still = () => Bun.sleep(1500)
  const scrollTo = (page: Page, top: number) =>
    page.getByRole('region', { name: 'Заявки' }).evaluate((element, to) => element.scrollTo({ top: to }), top)

  test('a row changed by hand is on the screen, for one read; the opening costs one', async () => {
    const { asked, row, problems } = await open()
    await row('claim 400').waitFor()
    await still()
    expect(asked.map(({ isCaused }) => isCaused)).toEqual([false])

    await run(`update claims set title = 'changed' where id = 395`)
    await row('changed').waitFor()
    await still()
    expect(asked.map(({ isCaused }) => isCaused)).toEqual([false, true])
    expect(problems).toEqual([])
  })

  test('at the top a new row comes in by itself, and what a person types in another one stays with it', async () => {
    const { page, row } = await open()
    const note = page.getByLabel('Заметка 398')
    await note.fill('half a wor')
    await page.getByRole('checkbox').nth(3).click()
    await note.focus()
    await run(`insert into claims values (401, 'new')`)
    await row('new').waitFor()
    await page.keyboard.press('End')
    await page.keyboard.type('d')
    expect(await note.inputValue()).toBe('half a word')
    await page.getByText(/Выбран\S* 1/u).waitFor()
  })

  test('deep in the list the rows stay where they are, and the new one waits under the button', async () => {
    const { page, asked, table, row } = await open()
    await row('claim 400').waitFor()
    for (let pages = 2; pages <= 5; pages += 1) {
      await scrollTo(page, 100_000)
      await until(() => asked.length === pages, `page ${String(pages)}`)
      await Bun.sleep(300)
    }
    await scrollTo(page, 6000)
    await Bun.sleep(300)
    const seen = () =>
      table.evaluate((element) => {
        const { top } = element.getBoundingClientRect()
        const first = [...element.querySelectorAll('tr[data-index]')].find(
          (tr) => tr.getBoundingClientRect().top >= top + 60,
        )!
        return { text: first.textContent, at: Math.round(first.getBoundingClientRect().top) }
      })
    const before = await seen()
    const { length } = asked

    await run(`insert into claims values (401, 'new')`)
    await page.getByRole('button', { name: 'Новых: 1' }).waitFor()
    await still()
    expect(await seen()).toEqual(before)
    /* More rows than one portion holds: every request of the read says that a change has caused it. */
    const caused = asked.slice(length)
    expect(caused.length).toBeGreaterThan(1)
    expect(caused.map(({ isCaused }) => isCaused)).not.toContain(false)
    expect(caused.filter(({ params }) => !params.has('cursor'))).toHaveLength(1)

    await page.getByRole('button', { name: 'Новых: 1' }).click()
    await row('new').waitFor()
  })

  test('a change while the first page is on its way is seen', async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    let isFirst = true
    const { asked, row, page } = await open({
      async hold(route) {
        if (!isFirst) return route.continue()
        isFirst = false
        /* Read before the change, and here after it. */
        const response = await route.fetch()
        await promise
        await route.fulfill({ response })
      },
    })
    await until(() => asked.length === 1)
    await Bun.sleep(500)
    await run(`update claims set title = 'changed' where id = 395`)
    await Bun.sleep(1000)
    resolve()
    await row('changed').waitFor()
    await page.waitForFunction(() => Reflect.get(window, 'probe')?.phase() === 'live')
    await still()
    expect(asked).toHaveLength(2)
  })

  test('without a connection an own write that has succeeded reads the list once, and the loaded rows stay', async () => {
    stand.network.passStatus = 503
    try {
      const { page, asked, row } = await open({ isOn: false })
      await row('claim 400').waitFor()
      await scrollTo(page, 100_000)
      await until(() => asked.length === 2, 'the second page')
      await still()
      asked.length = 0
      await run(`update claims set title = 'changed' where id = 351`)
      await page.evaluate(() => Reflect.get(window, 'probe').mutate(10))
      await still()
      expect(asked.map(({ params, isCaused }) => [params.get('limit'), params.has('cursor'), isCaused])).toEqual([
        ['100', false, true],
      ])
      await row('changed').waitFor()
    } finally {
      stand.network.passStatus = undefined
    }
  })

  test('read before the machinery is there: an own write reads it, and the connection brings what is changed later', async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    const file = await stand.machinery()
    const { page, asked, row } = await open({
      isOn: false,
      async prepare(own) {
        await own.route(`**/${file}`, async (route) => {
          await promise
          await route.continue()
        })
      },
    })
    await row('claim 400').waitFor()
    await still()
    await page.evaluate(() => Reflect.get(window, 'probe').mutate(10))
    await still()
    expect(asked).toHaveLength(2)

    resolve()
    await page.waitForFunction(() => Reflect.get(window, 'probe')?.phase() === 'live')
    await still()
    expect(asked).toHaveLength(2)
    await run(`update claims set title = 'changed' where id = 395`)
    await row('changed').waitFor()
    await still()
    expect(asked).toHaveLength(3)
  })

  test('kept alive out of sight it reads nothing, and shown again it reads what has changed, or nothing', async () => {
    const { asked, row, page } = await open()
    const button = page.getByRole('button', { name: 'Список' })
    await row('claim 400').waitFor()
    await button.click()
    await button.click()
    await still()
    expect(asked).toHaveLength(1)

    await button.click()
    await run(`update claims set title = 'changed' where id = 395`)
    await still()
    expect(asked).toHaveLength(1)
    await button.click()
    await row('changed').waitFor()
    await still()
    expect(asked).toHaveLength(2)
  })
})
