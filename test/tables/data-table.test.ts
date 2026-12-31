import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, Locator, Page, Route } from 'playwright-core'

import type { List } from '../../src/tables/index.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The list table in the build of a Nuxt UI project that names neither its classes nor what it is built of. There are two builds: the usual one,
   with `componentDetection`, and one without it but with Vue's warnings. Each engine looks at its own; the last test checks they look the same. */
setDefaultTimeout(60_000)

type Order = { id: number; number: string; amount: number; client: string }
/* A global of the page: only code inside `page.evaluate` uses it. */
declare const list: List<Order>
declare const buttons: { value: number }

interface Stand {
  dir: string
  server: ReturnType<typeof spawnServer>
  origin: string
}

async function build(env: Record<string, string>): Promise<Stand> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/list'),
    project: ['@iconify-json', '@internationalized', '@nuxt', '@tanstack', 'tailwindcss'],
  })
  await buildFixture(dir, env)
  const server = spawnServer(dir, {})
  return { dir, server, origin: await listeningUrl(server) }
}

const BUILDS = { usual: {}, warning: { PLAIN: '1' } }
const built = new Map<keyof typeof BUILDS, Stand>()

async function standOf(name: keyof typeof BUILDS): Promise<Stand> {
  const stand = built.get(name) ?? (await build(BUILDS[name]))
  built.set(name, stand)
  return stand
}

afterAll(async () => {
  for (const { dir, server } of built.values()) {
    server.kill()
    await server.exited
    await removeFixture(dir)
  }
})

const numberOf = (id: number) => `З-${String(id).padStart(5, '0')}`
const pass = (route: Route) => route.continue()
const refuse = (status: number, message?: string) => (route: Route) =>
  route.fulfill({ status, json: { statusCode: status, ...(message && { message }) } })
/* The server is down (the read does not retry a 500), and a refusal on the merits. */
const outage = refuse(500, 'Заказы временно недоступны')
const denied = refuse(422, 'Заказы временно недоступны')
const nothing = (route: Route) => route.fulfill({ json: { data: [], nextCursor: null, totalItems: 0 } })
/* What the table and its footer must not say during an outage. */
const NOTHING_TO_SAY = /Здесь пока ничего нет|Заказов пока нет|Ничего не нашлось|Не удалось загрузить дальше/u

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let context: BrowserContext | undefined
  let page: Page
  let answer: (route: Route) => Promise<void>
  let asked: URL[]
  let noise: string[]
  let own: Stand

  beforeAll(async () => {
    own = await standOf(engine === 'chromium' ? 'warning' : 'usual')
    browser = await launch()
  }, 600_000)
  afterAll(() => browser.close())
  beforeEach(() => {
    answer = pass
    asked = []
    noise = []
  })
  afterEach(async () => {
    await context?.close()
    context = undefined
    expect(noise).toEqual([])
  })

  async function open(
    path = '/',
    { width = 1280, height = 800, hasTouch = false, isMobile = false, stand = own, clock = false } = {},
  ): Promise<void> {
    await context?.close()
    context = await browser.newContext({
      viewport: { width, height },
      hasTouch,
      isMobile,
      /* Each opening gets its own orders: the ones it adds or deletes are not seen by the others. */
      extraHTTPHeaders: { 'x-book': crypto.randomUUID() },
    })
    await context.route('**/api/orders?*', (route) => {
      asked.push(new URL(route.request().url()))
      return answer(route)
    })
    page = await context.newPage()
    if (clock) await page.clock.install()
    page.setDefaultTimeout(15_000)
    page.on('console', (message) => {
      /* The browser reports the server's refusal itself. */
      const isRefusal = message.location().url.includes('/api/orders')
      if (['error', 'warning'].includes(message.type()) && !isRefusal) noise.push(message.text())
    })
    page.on('pageerror', (error) => noise.push(error.message))
    page.on('request', (request) => {
      if (/_nuxt_icon|iconify/u.test(request.url())) noise.push(`an icon from the network: ${request.url()}`)
    })
    await page.goto(`${stand.origin}${path}`)
  }

  const region = () => page.getByRole('region', { name: 'Заказы', exact: true })
  const table = () => page.getByRole('table').first()
  const row = (id: number) => page.locator('tr[data-index]', { hasText: numberOf(id) })
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const checkbox = (name: string) => page.getByRole('checkbox', { name, exact: true })
  const says = (text: string) => page.getByText(text).waitFor()
  const count = (text: string | RegExp) => page.getByText(text).count()
  /** The strip of `/query/notice` under the page header, and what the table says instead of rows. */
  const strip = () => page.locator('.read-notice')
  const panel = () => table().getByRole('alert')
  const path = () => new URL(page.url()).pathname

  /** Wait for a value; if it never comes, the comparison shows what is there. */
  async function until(read: () => unknown, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Bun.deepEquals(await read(), expected, true)) return
      await page.waitForTimeout(50)
    }
    expect(await read()).toEqual(expected)
  }

  /** Hold the answers to requests whose address contains `part` until the test lets them go. */
  function hold(part = ''): () => void {
    const { promise, resolve } = Promise.withResolvers<void>()
    answer = async (route) => {
      if (route.request().url().includes(part)) await promise
      await pass(route)
    }
    return () => {
      answer = pass
      resolve()
    }
  }

  const scroller = () => page.locator('[data-slot="root"]:has(> table)')
  const scrollTo = (top: number) => scroller().evaluate((element, y) => element.scrollTo({ top: y }), top)
  const scrolled = () => scroller().evaluate((element) => Math.round(element.scrollTop))
  /** Scroll to the end until what is needed shows below: the table estimates the height of unseen rows, and the end moves away. */
  const scrollUntil = (isDone: (footer: string) => boolean) =>
    until(async () => {
      await scrollTo(1_000_000)
      return isDone(await page.getByRole('status').first().innerText())
    }, true)
  const loadRows = (wanted: number) =>
    scrollUntil((footer) => Number(/Показано (?<rows>\d+) из/u.exec(footer)?.groups?.rows) >= wanted)

  /** Scroll to the end until this row stands there, for the same reason. */
  const endWith = (id: number) =>
    until(async () => {
      await scrollTo(1_000_000)
      return row(id).count()
    }, 1)

  /** Which row by number, where it stands and whether it has focus; nothing when it is not on the screen. */
  const placeOf = async (id: number) => {
    const [place] = await row(id).evaluateAll((found) =>
      found.map((element) => ({
        index: Number(element.dataset.index),
        top: Math.round(element.getBoundingClientRect().top),
        isFocused: element === document.activeElement,
      })),
    )
    return place
  }

  /** Put the row in the middle of the screen and wait for scrolling and loading to settle. */
  async function show(id: number) {
    for (let last; ;) {
      const now = await placeOf(id)
      if (now && Bun.deepEquals(now, last)) return now
      last = now
      await scroller().evaluate(
        (element, { number, guess }) => {
          const rows = [...element.querySelectorAll('tr[data-index]')]
          const found = rows.find(({ textContent }) => textContent.includes(number))
          if (found) found.scrollIntoView({ block: 'center' })
          else element.scrollTo({ top: guess })
        },
        { number: numberOf(id), guess: id * 70 },
      )
      await page.waitForTimeout(100)
    }
  }

  describe('states', () => {
    test('the first load shows a bar, not «empty»; then rows and the count', async () => {
      const release = hold()
      await open()
      await page.locator('table[aria-busy="true"]').waitFor()
      expect(await page.locator('tbody').innerText()).toBe('')
      release()
      await says('Показано 50 из 12 363')
      expect(await table().getAttribute('aria-busy')).toBeNull()
    })

    test('an empty list shows the words of the page and nothing to reset', async () => {
      answer = nothing
      await open()
      await says('Заказов пока нет')
      expect(await page.locator('tbody').getByRole('button').count()).toBe(0)
      expect(await count('Не удалось')).toBe(0)
    })

    test('empty because of search and a filter says so, and a button clears them', async () => {
      await open('/?search=такого-нет&status=new')
      await says('Ничего не нашлось')
      expect(await count('Заказов пока нет')).toBe(0)
      await button('Сбросить поиск и фильтры').click()
      await says('Показано 50 из 12 363')
      await until(() => /search|status/u.test(new URL(page.url()).search), false)
    })

    test('a filter set from the start is not what the person narrowed by: the words of the page, no reset', async () => {
      await open('/panel?of=Никто')
      await button('Создать заказ').waitFor()
      expect(await button('Сбросить поиск и фильтры').count()).toBe(0)
      /* The same values in another order are still the page's own. */
      await open('/panel?of=Никто&two&status=work,new')
      await button('Создать заказ').waitFor()
      /* A search narrows by itself. */
      await open('/panel?of=Никто&search=такого-нет')
      await button('Сбросить поиск и фильтры').waitFor()
      /* Another choice is the person's, and the reset clears it with the default. */
      await open('/panel?of=Никто&status=work')
      await button('Сбросить поиск и фильтры').click()
      await button('Создать заказ').waitFor()
    })

    test('a refusal is named in the words of the server, not «empty», and «Повторить» brings the rows back', async () => {
      answer = denied
      await open()
      const alert = page.getByRole('alert')
      await alert.waitFor()
      expect(await alert.innerText()).toMatch(/^Не удалось загрузить\s+Заказы временно недоступны\s+Повторить$/u)
      expect(await count('Заказов пока нет')).toBe(0)
      answer = pass
      await button('Повторить').click()
      await says('Показано 50 из 12 363')
      expect(await alert.count()).toBe(0)
    })

    test('a refused new selection: the previous rows do not pose as the answer', async () => {
      await open()
      await row(1).waitFor()
      answer = denied
      await button('Номер').click()
      await says('Не удалось загрузить')
      expect(await page.locator('tr[data-index]').count()).toBe(0)
    })

    test('a late answer: the previous rows fade but still open; a quick one has nothing to fade', async () => {
      await open()
      await row(1).waitFor()
      await page.clock.install()
      await page.clock.pauseAt(Date.now() + 60_000)
      const opacity = () => page.locator('tbody').evaluate((body) => getComputedStyle(body).opacity)
      const release = hold()
      await button('Номер').click()
      await until(() => asked.length, 2)
      await page.clock.runFor(150)
      expect(await table().getAttribute('aria-busy')).toBeNull()
      await page.clock.runFor(100)
      await until(opacity, '0.5')
      expect(await table().getAttribute('aria-busy')).toBe('true')
      release()
      await until(opacity, '1')
      await until(
        () =>
          page
            .locator('tr[data-index="0"]')
            .innerText()
            .then((text) => text.includes(numberOf(1))),
        true,
      )
      expect(new URL(page.url()).searchParams.get('sortBy')).toBe('number')
    })

    test('an empty answer keeps its words while the next one is on its way', async () => {
      await open('/?search=такого-нет')
      await says('Ничего не нашлось')
      const release = hold()
      await page.getByRole('textbox', { name: 'Поиск' }).fill('')
      await page.keyboard.press('Enter')
      await page.locator('table[aria-busy="true"]').waitFor()
      expect(await count('Ничего не нашлось')).toBe(1)
      release()
      await row(1).waitFor()
    })

    test('a refused next page: rows stay, it does not retry by itself, «Повторить» goes on', async () => {
      await open()
      answer = (route) => (route.request().url().includes('cursor=100') ? denied(route) : pass(route))
      await scrollUntil((footer) => footer.includes('Не удалось загрузить дальше. Заказы временно недоступны'))
      await scrollTo(0)
      await endWith(100)
      expect(asked).toHaveLength(3)
      answer = pass
      await button('Повторить').click()
      await says('Показано 150 из 12 363')
    })

    test('an outage: the table stays as before the first answer, the strip speaks and re-reads it', async () => {
      const again = () => strip().getByRole('button', { name: 'Повторить' }).click()
      const busy = () => table().getAttribute('aria-busy')
      answer = outage
      await open('/?status=new')
      await strip().waitFor()
      expect([await busy(), await page.locator('tbody').innerText()]).toEqual(['true', ''])
      expect([await panel().count(), await count(NOTHING_TO_SAY)]).toEqual([0, 0])
      answer = pass
      await again()
      await says('Показано 50 из 4 121')
      await until(() => strip().count(), 0)

      answer = outage
      await button('Номер').click()
      await strip().waitFor()
      expect([await page.locator('tr[data-index]').count(), await busy(), await panel().count()]).toEqual([
        0,
        'true',
        0,
      ])
      answer = pass
      await again()
      await row(1).waitFor()
      await until(() => strip().count(), 0)

      answer = outage
      await page.evaluate(() => list.refreshHead())
      await strip().filter({ hasText: 'не обновляются' }).waitFor()
      expect([await row(1).count(), await panel().count()]).toEqual([1, 0])
    })

    test('one voice through a 503 outage and its retries, and the rows come back without a click', async () => {
      answer = refuse(503)
      await open('/', { clock: true })
      /* Every message on the screen, after each half a second of the page's time. */
      const seen: string[] = []
      const look = async () => {
        await page.clock.runFor(500)
        await page.waitForTimeout(20)
        seen.push(String([await strip().count(), await panel().count(), await count(NOTHING_TO_SAY)]))
      }
      /* The read retries a 503 by itself for up to 15 s before the strip hears of it. */
      while (seen.at(-1) !== '1,0,0' && seen.length < 80) await look()
      const spoke = seen.length - 1
      expect(new Set(seen.slice(0, spoke))).toEqual(new Set(['0,0,0']))
      const before = asked.length
      for (let step = 0; step < 100; step += 1) await look()
      /* Those 50 s took in a retry of the strip's own, with its pauses. */
      expect(asked.length).toBeGreaterThan(before)
      expect(new Set(seen.slice(spoke))).toEqual(new Set(['1,0,0']))
      answer = pass
      while ((await row(1).count()) === 0 && seen.length < 500) await look()
      await row(1).waitFor()
      expect([...new Set(seen)].toSorted()).toEqual(['0,0,0', '1,0,0'])
      await page.clock.runFor(2000)
      await until(() => strip().count(), 0)
    })

    test('a failed next page on an outage: the footer keeps the count, the strip speaks and brings the page', async () => {
      await open()
      answer = (route) => (route.request().url().includes('cursor=100') ? outage(route) : pass(route))
      await loadRows(100)
      await until(async () => {
        await scrollTo(1_000_000)
        return strip().count()
      }, 1)
      const footer = (await page.getByRole('status').first().innerText()).replaceAll(/\s+/gu, ' ')
      expect([footer, await panel().count()]).toEqual(['Показано 100 из 12 363', 0])
      expect(await table().getAttribute('aria-busy')).toBeNull()
      await scrollTo(0)
      await endWith(100)
      expect(asked).toHaveLength(3)
      answer = pass
      await strip().getByRole('button', { name: 'Повторить' }).click()
      await says('Показано 150 из 12 363')
      await until(() => strip().count(), 0)
    })

    test.each([
      [403, 'Нет доступа'],
      [404, 'Не найдено'],
    ] as const)('a %i is not cured by a repeat: the table says so without «Повторить»', async (status, words) => {
      await open()
      answer = (route) => (route.request().url().includes('cursor=100') ? refuse(status)(route) : pass(route))
      await scrollUntil((footer) => footer.includes(`Не удалось загрузить дальше. ${words}`))
      expect(await button('Повторить').count()).toBe(0)
      answer = refuse(status)
      await button('Номер').click()
      await panel().waitFor()
      expect(await panel().innerText()).toMatch(new RegExp(`^Не удалось загрузить\\s+${words}$`, 'u'))
      expect(await button('Повторить').count()).toBe(0)
      /* The strip looks around once a second. */
      await page.waitForTimeout(2500)
      expect(await strip().count()).toBe(0)
    })

    test('with `ownFailure` the table says it all, an outage too, and the strip stays silent', async () => {
      const silent = async () => {
        await page.waitForTimeout(2500)
        expect(await strip().count()).toBe(0)
      }
      answer = outage
      await open('/?own')
      await panel().waitFor()
      expect(await panel().innerText()).toMatch(/^Не удалось загрузить\s+Заказы временно недоступны\s+Повторить$/u)
      await silent()
      answer = (route) => (route.request().url().includes('cursor=') ? outage(route) : pass(route))
      await button('Повторить').click()
      await row(1).waitFor()
      await scrollUntil((footer) => footer.includes('Не удалось загрузить дальше. Заказы временно недоступны'))
      await silent()
      answer = outage
      await page.evaluate(() => list.refreshHead())
      await silent()
    })

    test('all shown says «Всего»', async () => {
      await open('/?search=З-1236')
      await says('Всего 4')
    })
  })

  describe('selection', () => {
    const sum = (...ids: number[]) =>
      ids.reduce((total, id) => total + (((id - 1) * 7919) % 100_000) + 0.5, 0).toLocaleString('ru')
    const chosen = (text: string) =>
      page
        .getByRole('status')
        .filter({ hasText: `Выбрано ${text}` })
        .waitFor()

    test('survives loading, order and search, and the sum knows the rows that left', async () => {
      await open()
      await checkbox('Выбрать строку 1').click()
      await checkbox('Выбрать строку 2').click()
      await chosen(`2 на ${sum(1, 2)}`)
      await loadRows(100)
      await page.getByRole('textbox', { name: 'Поиск' }).fill('З-1236')
      await page.keyboard.press('Enter')
      await says('Всего 4')
      expect(await page.getByRole('checkbox', { checked: true }).count()).toBe(0)
      await checkbox('Выбрать строку 1').click()
      await chosen(`3 на ${sum(1, 2, 12_360)}`)
      await page.getByRole('textbox', { name: 'Поиск' }).fill('')
      await page.keyboard.press('Enter')
      await row(1).waitFor()
      expect(await row(1).getByRole('checkbox').isChecked()).toBe(true)
      expect(await row(3).getByRole('checkbox').isChecked()).toBe(false)
      /* An edit of one's own row changes the sum too. */
      await page.evaluate(() => list.updateRow(({ id }) => id === 1, { amount: 1_000_000 }))
      await until(
        () =>
          page
            .getByRole('status')
            .first()
            .innerText()
            .then((text) => text.includes('Выбрано 3 на 1')),
        true,
      )
      await button('Снять выбор').click()
      expect(await page.getByRole('checkbox', { checked: true }).count()).toBe(0)
    })

    test('«Выбрать все» takes what is shown; after more has loaded it is no longer all', async () => {
      await open()
      const all = checkbox('Выбрать все показанные')
      await all.click()
      await chosen('50')
      /* The third page never comes: the number of rows under the checkbox does not change. */
      answer = async (route) => {
        if (route.request().url().includes('cursor=50')) await pass(route)
      }
      expect(await all.getAttribute('aria-checked')).toBe('true')
      await loadRows(100)
      expect(await all.getAttribute('aria-checked')).toBe('mixed')
      await all.click()
      await chosen('100')
      await all.click()
      await until(() => count('Выбрано'), 0)
    })

    test('a near miss of the checkbox in its cell checks the row instead of opening it', async () => {
      await open()
      await row(2)
        .locator('td')
        .first()
        .click({ position: { x: 3, y: 3 } })
      await chosen('1')
      expect(path()).toBe('/')
    })

    test('with nowhere to go, a click and Space check the row', async () => {
      await open('/pick')
      await row(3).click()
      await chosen('1')
      expect(await row(3).getByRole('checkbox').isChecked()).toBe(true)
      await row(4).focus()
      await page.keyboard.press('Space')
      await chosen('2')
    })
  })

  describe('rows that leave', () => {
    const footer = () => page.getByRole('status').first().innerText()

    test('a row the page removes leaves the selection too', async () => {
      await open()
      await row(1).waitFor()
      await checkbox('Выбрать строку 1').click()
      await checkbox('Выбрать строку 2').click()
      await until(async () => /Выбрано 2/u.test(await footer()), true)
      await button(`Удалить ${numberOf(1)}`).click()
      await until(async () => /Выбрано 1\D/u.test(await footer()), true)
    })

    test('a colleague deletes a row below the first page: it leaves the screen and the sum', async () => {
      await open()
      await row(1).waitFor()
      await loadRows(100)
      await show(60)
      await row(60).getByRole('checkbox').click()
      await until(async () => /Выбрано 1\D/u.test(await footer()), true)
      await page.evaluate(async () => {
        await fetch('/api/orders/60', { method: 'DELETE' })
        await list.refreshHead()
      })
      await until(() => row(60).count(), 0)
      await until(async () => /Выбрано/u.test(await footer()), false)
      await row(61).waitFor()
    })
  })

  test("the words of a refusal are the project's own", async () => {
    answer = refuse(429)
    await open('/?words')
    await says('Слишком часто. Подождите минуту.')
  })

  describe('a click on a row', () => {
    const client = (id: number) => row(id).getByText('Ромашка')
    async function newTab(act: () => Promise<void>): Promise<string> {
      const [opened] = await Promise.all([context!.waitForEvent('page'), act()])
      await opened.waitForURL((url) => url.pathname !== '/' && url.protocol !== 'about:')
      const { pathname, search } = new URL(opened.url())
      return `${pathname}${search}`
    }

    test('opens the page, from the keyboard too', async () => {
      await open()
      await client(1).click()
      await page.getByRole('heading', { name: 'Заказ 1' }).waitFor()
      await open()
      await row(2).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('heading', { name: 'Заказ 2' }).waitFor()
    })

    test('the wheel and Ctrl open a new tab and this one stays', async () => {
      await open()
      expect(await newTab(() => client(1).click({ button: 'middle' }))).toBe('/orders/1')
      expect(await newTab(() => client(5).click({ modifiers: ['Control'] }))).toBe('/orders/5')
      expect(path()).toBe('/')
      expect(context!.pages()).toHaveLength(3)
    })

    test('selecting text does not open the row', async () => {
      await open()
      const box = (await client(1).boundingBox())!
      await page.mouse.move(box.x + 1, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 })
      await page.mouse.up()
      expect(await page.evaluate(() => getSelection()?.toString())).toMatch(/омашк/u)
      await client(1).click()
      await page.getByRole('heading', { name: 'Заказ 1' }).waitFor()
    })

    test('a link and a button inside a row act on their own', async () => {
      await open()
      const link = (id: number) => row(id).getByRole('link', { name: 'Переписка' })
      expect(await newTab(() => link(1).click({ button: 'middle' }))).toBe('/orders/1?tab=chat')
      expect(context!.pages()).toHaveLength(2)
      await button(`Удалить ${numberOf(1)}`).click()
      await says('Показано 49 из 12 362')
      expect(path()).toBe('/')
      await link(2).click()
      await page.waitForURL('**/orders/2?tab=chat')
    })

    test('a panel instead of a page', async () => {
      await open('/panel')
      await row(13).click()
      await page.getByRole('dialog', { name: numberOf(13) }).waitFor()
      expect(path()).toBe('/panel')
    })

    test('a tap', async () => {
      await open('/', { width: 390, height: 700, hasTouch: true })
      await row(3).getByText(numberOf(3)).tap()
      await page.getByRole('heading', { name: 'Заказ 3' }).waitFor()
    })
  })

  describe('the place in the list', () => {
    /** Open a row of the third page. Under the 150th, the last of it, the screen already showed the fourth. */
    async function openDeep(id = 150) {
      await open()
      await loadRows(200)
      const left = await show(id)
      await row(id).getByText(numberOf(id)).click()
      await page.getByRole('heading', { name: `Заказ ${id}` }).waitFor()
      /* The page of a row has its own list: it does not take the place of the previous one. */
      await page.locator('tr[data-index]').first().waitFor()
      return { ...left, isFocused: true }
    }
    const isBusy = () => table().getAttribute('aria-busy')
    /** The page with this cursor is still on its way: the faded start of the list stands, not what has already arrived. */
    async function expectWaiting(cursor: string): Promise<void> {
      await until(() => asked.at(-1)?.searchParams.get('cursor'), cursor)
      expect([await isBusy(), await scrolled()]).toEqual(['true', 0])
    }

    test('with history «push», «Back» finds the row in an entry the list pushed, and then undoes its choice', async () => {
      await open('/?history=push')
      await row(1).waitFor()
      await page.evaluate(() => list.setSort('createdAt', 'asc'))
      await row(12_363).waitFor()
      await page.evaluate(() => list.setSort('createdAt', 'desc'))
      await row(1).waitFor()
      await loadRows(200)
      const left = await show(150)
      await row(150).getByText(numberOf(150)).click()
      await page.getByRole('heading', { name: 'Заказ 150' }).waitFor()
      await page.goBack()
      await until(() => placeOf(150), { ...left, isFocused: true })
      await page.goBack()
      await until(() => new URL(page.url()).searchParams.get('sortOrder'), 'asc')
    })

    test('«Back» returns to the same row, even on the third page; «Forward» and «Back» again too', async () => {
      const left = await openDeep()
      const release = hold('cursor=50')
      await page.goBack()
      await expectWaiting('50')
      release()
      await until(() => placeOf(150), left)
      await page.goForward()
      await page.getByRole('heading', { name: 'Заказ 150' }).waitFor()
      await page.goBack()
      await until(() => placeOf(150), left)
    })

    test('the last row of the first page returns to its height, not to the bottom edge', async () => {
      const left = await openDeep(50)
      const release = hold('cursor=50')
      await page.goBack()
      /* The first page is shown from memory at once, and below its last row there is nothing to scroll yet. */
      await until(async () => (await placeOf(50))?.isFocused, true)
      release()
      await until(() => placeOf(50), left)
    })

    test('new rows came on top meanwhile: the same row, though it moved to the next page', async () => {
      const left = await openDeep(140)
      await page.evaluate(async () => {
        for (let made = 0; made < 12; made += 1) await fetch('/api/orders', { method: 'POST' })
      })
      const release = hold('cursor=150')
      await page.goBack()
      await expectWaiting('150')
      release()
      await until(() => placeOf(140), { ...left, index: left.index + 12 })
    })

    test('the row is gone: the next one takes its place', async () => {
      const left = await openDeep()
      await page.evaluate(() => fetch('/api/orders/150', { method: 'DELETE' }))
      await page.goBack()
      await until(() => placeOf(151), left)
    })

    test('a link and F5 open the list from the start', async () => {
      const left = await openDeep()
      const expectTop = async () => {
        await row(1).waitFor()
        await until(isBusy, null)
        expect(await scrolled()).toBe(0)
      }
      await page.getByRole('link', { name: 'Все заказы' }).click()
      await expectTop()
      await page.goBack()
      await page.getByRole('heading', { name: 'Заказ 150' }).waitFor()
      await page.goBack()
      await until(() => placeOf(150), left)
      await page.reload()
      await expectTop()
    })

    test('«Back» and straight into the search: the late row takes neither the focus nor what was typed', async () => {
      await openDeep()
      const release = hold()
      await page.goBack()
      await page.getByRole('textbox', { name: 'Поиск' }).click()
      await page.keyboard.type('З-12')
      /* The answer is late by now: its arrival stops the spinner beside the field, and the rerender must keep what was typed. */
      await until(isBusy, 'true')
      release()
      await until(isBusy, null)
      await page.keyboard.type('36')
      await page.keyboard.press('Enter')
      await says('Всего 4')
    })

    test('a shorter selection is drawn from its start even if the browser tells of no scroll', async () => {
      await open()
      await row(1).waitFor()
      await loadRows(100)
      /* WebKit can clamp the position of a shorter list without a scroll event: here no event of the browser's arrives at all. */
      await page.evaluate(() => {
        for (const type of ['scroll', 'scrollend']) {
          addEventListener(
            type,
            (event) => {
              if (event.isTrusted) event.stopImmediatePropagation()
            },
            true,
          )
        }
      })
      const search = page.getByRole('textbox', { name: 'Поиск' })
      await search.fill('З-1236')
      await page.keyboard.press('Enter')
      await says('Всего 4')
      await search.fill('')
      await page.keyboard.press('Enter')
      await says('Показано 50 из 12 363')
      await row(1).waitFor()
      expect(await scrolled()).toBe(0)
    })

    test('new rows wait under a button while those on the screen stay', async () => {
      await open()
      await loadRows(100)
      const before = await show(30)
      await page.evaluate(async () => {
        await fetch('/api/orders', { method: 'POST' })
        await list.refreshHead()
      })
      const pill = (await button('Новых: 1').boundingBox())!
      expect(pill.height).toBeGreaterThanOrEqual(24)
      expect(await placeOf(30)).toEqual(before)
      await button('Новых: 1').click()
      await page.locator('tr[data-index="0"]', { hasText: 'Н-1' }).waitFor()
      await until(scrolled, 0)
      expect(await count('Новых')).toBe(0)
    })

    test('«Наверх» only deep down, and it lies over no row', async () => {
      await open()
      await row(1).waitFor()
      expect(await button('Наверх').count()).toBe(0)
      await scrollTo(1000)
      const up = (await button('Наверх').boundingBox())!
      const rows = (await scroller().boundingBox())!
      expect(up.y, 'a press on a row menu must not scroll up instead').toBeGreaterThanOrEqual(rows.y + rows.height - 1)
      await button('Наверх').click()
      await until(scrolled, 0)
      await until(() => button('Наверх').count(), 0)
    })

    test('tall rows on a phone: End reaches the end of what is loaded, and the next page comes', async () => {
      await open('/?tall', { width: 390, height: 700 })
      await row(1).waitFor()
      /* 50 rows of 217 to 297 px: the rows not drawn count as the drawn ones, not as 65 px. */
      await until(async () => (await scroller().evaluate((element) => element.scrollHeight)) > 10_000, true)
      await region().focus()
      await page.keyboard.press('End')
      expect(await scrolled(), 'a jump: a smooth scroll past rows not yet drawn stops halfway').toBeGreaterThan(8000)
      await until(async () => /Показано (?:1|2)\d\d из/u.test(await page.getByRole('status').first().innerText()), true)
      /* Past rows never drawn, on the way back up. */
      await button('Наверх').click()
      await until(scrolled, 0)
      await region().focus()
      await page.keyboard.press('End')
      await until(async () => (await scrolled()) > 10_000, true)
      await page.keyboard.press('Home')
      await until(scrolled, 0)
    })
  })

  describe('layout', () => {
    const widths = () =>
      page.locator('th').evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)))
    const LONG = 'Оченьдлинноеназваниебезединогопробела'.repeat(8)

    test('columns: own widths, the rest by shares; neither loading nor a long word moves them', async () => {
      await open()
      await row(1).waitFor()
      const inner = await scroller().evaluate((element) => element.clientWidth)
      const rest = inner - (40 + 120 + 180 + 110 + 130 + 64)
      const expected = [40, 120, 180 + rest * 0.75, 110 + rest * 0.25, 130, 64]
      const before = await widths()
      for (const [index, width] of before.entries()) expect(Math.abs(width - expected[index]!)).toBeLessThanOrEqual(1)
      await page.evaluate((word) => list.updateRow(() => true, { client: word, number: word }), LONG)
      const client = page.locator('tr[data-index="0"] td', { hasText: 'Переписка' })
      /* How far the text sticks out of its cell onto the next one. */
      const spill = () =>
        client.evaluate((cell) => {
          const text = document.createRange()
          text.selectNodeContents(cell)
          return text.getBoundingClientRect().right - cell.getBoundingClientRect().right
        })
      expect(await client.innerText()).toContain(LONG)
      expect(await spill()).toBeLessThanOrEqual(0)
      expect(await widths()).toEqual(before)
      await loadRows(100)
      expect(await widths()).toEqual(before)
    })

    test('the window width changes and the scroll stays', async () => {
      await open()
      await show(30)
      const before = await scrolled()
      const wide = await widths()
      await page.setViewportSize({ width: 1000, height: 800 })
      await until(async () => (await widths())[2]! < wide[2]!, true)
      expect(Math.abs((await scrolled()) - before)).toBeLessThan(300)
      await row(30).waitFor()
    })

    test('a phone: columns no narrower than their limit, the table scrolls sideways, not the page', async () => {
      await open('/', { width: 390, height: 700 })
      await row(1).waitFor()
      expect(await widths()).toEqual([40, 120, 180, 110, 130, 64])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      const footer = (await page.getByText('Показано 50 из 12 363').boundingBox())!
      expect(footer.y + footer.height).toBeLessThanOrEqual(700)
    })

    test('a phone: words and buttons instead of rows are on the screen, not past the edge of a wide table', async () => {
      const inside = async (part: Locator) => {
        const { x, width } = (await part.boundingBox())!
        return x >= 0 && x + width <= 390
      }
      answer = denied
      await open('/', { width: 390, height: 700 })
      await says('Не удалось загрузить')
      expect(await inside(page.getByText('Заказы временно недоступны'))).toBe(true)
      expect(await inside(button('Повторить'))).toBe(true)
      await scroller().evaluate((element) => element.scrollTo({ left: 1000 }))
      expect(await inside(button('Повторить'))).toBe(true)
      answer = nothing
      await button('Повторить').click()
      await says('Заказов пока нет')
      expect(await inside(page.getByText('Заказов пока нет'))).toBe(true)
    })

    test('a page with no height to give: the table scrolls by itself, no taller than the screen', async () => {
      await open('/pick', { height: 500 })
      await row(1).waitFor()
      expect(await scroller().evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(500)
      await loadRows(100)
    })

    test('what belongs to the page: a row colour, an expanded row, a cell class that must not wrap', async () => {
      await open('/panel')
      await says('Сумма 0.5')
      const color = (id: number) => row(id).evaluate((element) => getComputedStyle(element).backgroundColor)
      expect(await color(1)).not.toBe(await color(13))
      const height = (cell: number) =>
        row(13).evaluate((element: HTMLTableRowElement, index) => {
          const range = document.createRange()
          range.selectNodeContents(element.cells[index]!)
          return range.getBoundingClientRect().height
        }, cell)
      expect(await height(2)).toBe(await height(0))
      expect((await widths()).at(-1)).toBe(110)
      /* A chart in the expanded row must not break its labels letter by letter: only the columns' cells cut long words. */
      const wrap = (selector: string) =>
        page
          .locator(selector)
          .first()
          .evaluate((cell) => getComputedStyle(cell).overflowWrap)
      expect(await wrap('tr[data-index] > td')).toBe('anywhere')
      expect(await wrap('tr:not([data-index]) > td:has-text("Сумма 0.5")')).toBe('normal')
    })

    test('a phone with the keyboard up: the column headers stay clear of the footer', async () => {
      await open('/', { width: 390, height: 844, hasTouch: true })
      await row(1).waitFor()
      /* Room for the header of the table and a little more: what a keyboard leaves of a short phone. */
      const top = (await region().boundingBox())!.y
      await page.setViewportSize({ width: 390, height: Math.round(top) + 47 })
      await until(
        () =>
          button('Номер').evaluate((element) => {
            const { x, y, width, height } = element.getBoundingClientRect()
            return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
          }),
        true,
      )
    })

    test('columns wider than the table are named once on a laptop in development, not on a phone or in production', async () => {
      await open('/?wide', { width: 390 })
      await row(1).waitFor()
      await page.waitForTimeout(300)
      expect(noise).toEqual([])
      await open('/?wide')
      await row(1).waitFor()
      await page.waitForTimeout(300)
      await page.setViewportSize({ width: 1200, height: 800 })
      await page.waitForTimeout(300)
      /* Chromium looks at the build with Vue's warnings, WebKit at the production one. */
      expect(noise).toEqual(engine === 'chromium' ? [expect.stringContaining('past the edge')] : [])
      noise.length = 0
    })
  })

  describe('the edges of a table wider than its place', () => {
    /** Which edges are shaded: the right one by the box or, with a pinned column, by its cells. */
    const shades = () =>
      scroller().evaluate((element) => {
        const box = element.parentElement!
        const opacity = (part: Element | null, pseudo: string) =>
          part === null ? 0 : Number(getComputedStyle(part, pseudo).opacity)
        return {
          left: opacity(box, '::before') > 0.5,
          right: opacity(box, '::after') > 0.5,
          column: ['th', 'td'].map((cell) => opacity(box.querySelector(`${cell}[data-pinned=right]`), '::after') > 0.5),
        }
      })
    const NONE = { left: false, right: false, column: [false, false] }
    const slide = (left: number) => scroller().evaluate((element, x) => element.scrollTo({ left: x }), left)
    const slid = () => scroller().evaluate((element) => Math.round(element.scrollLeft))
    const pinned = () => page.locator('tr[data-index="0"] > td[data-pinned=right]').count()
    const act = (id: number, number = 1) => button(`Кнопка ${number} ${numberOf(id)}`)
    /** The colour of the page at a point. */
    const colorAt = async (x: number, y: number) =>
      (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64')

    test('the shade stands where columns are hidden, and left of the buttons of the row, which stay', async () => {
      await open('/edge', { width: 390, height: 700 })
      await row(1).waitFor()
      await until(shades, { ...NONE, column: [true, true] })
      const [cell] = await row(1)
        .locator('td[data-pinned]')
        .evaluateAll((cells) => cells.slice(-1))
      expect(cell).toBeDefined()
      const box = (await act(1).boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(390)
      await act(1).click()
      expect(path()).toBe('/edge')
      await slide(60)
      await until(shades, { left: true, right: false, column: [true, true] })
      expect((await act(1).boundingBox())!.x).toBe(box.x)
      await slide(9999)
      await until(shades, { ...NONE, left: true })
      /* The table fits: neither a shade nor a pinned column. */
      await page.setViewportSize({ width: 1000, height: 700 })
      await until(shades, NONE)
      await until(pinned, 0)
    })

    test('columns that come later are counted without the table changing its place', async () => {
      await open('/edge', { width: 620, height: 700 })
      await row(1).waitFor()
      await page.waitForTimeout(300)
      expect([await shades(), await pinned()]).toEqual([NONE, 0])
      await page.evaluate(() => void (buttons.value = 3))
      await until(shades, { ...NONE, column: [true, true] })
    })

    test('buttons that would take too much of a phone scroll away, with a shade at the edge; on a wider table they stay', async () => {
      await open('/edge?buttons=4', { width: 390, height: 700, hasTouch: true, isMobile: true })
      await row(1).waitFor()
      await until(shades, { ...NONE, right: true })
      expect(await pinned()).toBe(0)
      await slide(9999)
      await until(shades, { ...NONE, left: true })
      await page.setViewportSize({ width: 600, height: 700 })
      await until(pinned, 1)
    })

    test('a project that pins columns itself keeps its own', async () => {
      await open('/edge?own', { width: 390, height: 700 })
      await row(1).waitFor()
      await until(pinned, 1)
      expect(await row(1).locator('td[data-pinned=right]').innerText()).toBe('0.5')
      await until(shades, { ...NONE, column: [true, true] })
    })

    test('a pinned cell hides what passes under it and has the colour of its row', async () => {
      await open('/edge', { width: 390, height: 700 })
      await row(1).waitFor()
      await until(pinned, 1)
      await checkbox('Выбрать строку 2').click()
      await row(5).hover({ position: { x: 100, y: 10 } })
      const looks: string[] = []
      for (const id of [1, 2, 3, 5]) {
        const { y } = (await row(id).boundingBox())!
        const color = await colorAt(370, y + 4)
        expect(await colorAt(130, y + 4), `row ${id}`).toBe(color)
        looks.push(color)
      }
      expect(new Set(looks).size, 'plain, chosen, coloured, hovered as chosen').toBe(3)
      /* Text of the column under it: nothing of it shows anywhere in the cell. */
      const cell = (await row(4).locator('td').last().boundingBox())!
      const ground = () =>
        page.screenshot({ clip: { x: cell.x + 1, y: cell.y + 2, width: 6, height: cell.height - 4 } })
      const still = await ground()
      for (const left of [20, 45, 80]) {
        await slide(left)
        await page.waitForTimeout(50)
        expect((await ground()).equals(still), `scrolled by ${left}`).toBe(true)
      }
    })

    test('what the keyboard reaches stands clear of the pinned column and of the shade', async () => {
      await open('/edge', { width: 390, height: 700 })
      await row(1).waitFor()
      await until(pinned, 1)
      const header = button('Сумма')
      await checkbox('Выбрать все показанные').focus()
      /* In sight for the browser, which would leave it there, and under the pinned column. */
      await slide(110)
      const under = (await header.boundingBox())!
      expect(under.x + under.width).toBeLessThan(380)
      await page.keyboard.press('Tab')
      await until(() => header.evaluate((element) => element === document.activeElement), true)
      const edge = (await act(1).locator('xpath=..').boundingBox())!.x
      const { x, width } = (await header.boundingBox())!
      expect(x + width).toBeLessThanOrEqual(edge - 16)
      /* The buttons of the rows are in view already: going through them does not drag the table along. */
      await slide(10)
      for (const id of [1, 2, 3]) {
        await act(id).focus()
        await page.waitForTimeout(50)
        expect(await slid(), `button of row ${id}`).toBe(10)
      }
    })

    test.each([
      ['a mouse', 32, false],
      ['a finger', 40, true],
    ])('`actionsColumn` under %s: %d px each, a gap between them, all inside the cell', async (_, size, isMobile) => {
      await open('/edge?buttons=3', { width: 390, height: 700, hasTouch: isMobile, isMobile })
      await row(1).waitFor()
      const cell = (await act(1).locator('xpath=..').boundingBox())!
      const boxes = await Promise.all([1, 2, 3].map(async (number) => (await act(1, number).boundingBox())!))
      for (const [index, box] of boxes.entries()) {
        expect([box.width, box.height]).toEqual([size, size])
        expect(box.x - (index === 0 ? cell.x : boxes[index - 1]!.x + size)).toBeGreaterThanOrEqual(index === 0 ? 8 : 4)
      }
      expect(cell.x + cell.width - boxes[2]!.x - size).toBeGreaterThanOrEqual(7.5)
      expect(cell.height, 'the row is as high as one line of text makes it').toBeLessThanOrEqual(54)
    })

    test('a small button that stands alone in a column the project made takes a press around it, two do not', async () => {
      /** How far from the middle of a button a press still belongs to it: left, right, up, down. */
      const reach = (number: number) =>
        act(3, number).evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect()
          const far = (dx: number, dy: number): number => {
            const at = (step: number) =>
              document.elementFromPoint(x + width / 2 + dx * step, y + height / 2 + dy * step)
            let step = 0
            while (step < 30 && element.contains(at(step + 1))) step += 1
            return step
          }
          return [far(-1, 0), far(1, 0), far(0, -1), far(0, 1)]
        })
      const finger = { width: 390, height: 700, hasTouch: true, isMobile: true }
      await open('/edge?plain&buttons=1', finger)
      await row(3).waitFor()
      const { width, height } = (await act(3).boundingBox())!
      expect([width, height], 'the look stays').toEqual([24, 24])
      expect(Math.min(...(await reach(1)))).toBeGreaterThanOrEqual(19)

      /* In this cell the second stands under the first: neither may take a press meant for the other. */
      await open('/edge?plain&buttons=2', finger)
      await row(3).waitFor()
      for (const number of [1, 2])
        for (const step of await reach(number)) expect(step, `button ${number}`).toBeWithin(11, 13)

      await open('/edge?plain&buttons=1', { width: 390, height: 700 })
      await row(3).waitFor()
      expect(Math.max(...(await reach(1))), 'with a mouse as before').toBeLessThanOrEqual(12)
    })

    test('a phone on its side: under something tall two rows are left, if the box around scrolls', async () => {
      const height = () => scroller().evaluate((element) => element.clientHeight)
      await open('/edge?box=auto', { width: 844, height: 390 })
      await row(2).waitFor()
      await until(async () => (await height()) > 180, true)
      const outer = page.locator('main')
      await outer.evaluate((element) => element.scrollTo({ top: 9999 }))
      for (const id of [1, 2]) {
        const { y, height: tall } = (await row(id).boundingBox())!
        expect(y + tall, `row ${id}`).toBeLessThanOrEqual(390)
      }
      /* The same box upright takes what is left, as before. */
      await page.setViewportSize({ width: 390, height: 844 })
      await until(() => outer.evaluate((element) => element.scrollHeight - element.clientHeight), 0)
      /* A box that does not scroll would hide the end of the list for good. */
      await open('/edge?box=hidden', { width: 844, height: 390 })
      await row(1).waitFor()
      await page.waitForTimeout(200)
      expect(await page.locator('main').evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0)
    })
  })

  describe('a tab from the start, own words, columns by width, a spinner', () => {
    const headers = () => page.locator('thead th').allInnerTexts()
    /** Room left beside the header cells: a column that left must not leave a hole. */
    const gap = () =>
      scroller().evaluate(
        (element) =>
          element.clientWidth -
          [...element.querySelectorAll('th')].reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0),
      )

    test('the initial tab is asked for at once and stays out of the address; its cached rows show on return', async () => {
      await open('/tabs')
      await row(5).waitFor()
      expect(asked.map((url) => url.searchParams.get('client'))).toEqual(['Ромашка'])
      /* Neither the initial tab nor the default sort is written. */
      expect(new URL(page.url()).search).toBe('')
      await page.getByRole('link', { name: 'Выбор' }).click()
      await page.getByRole('heading', { name: 'Выберите заказы' }).waitFor()
      const release = hold('client=')
      await page.goBack()
      /* From memory: the answer is still held. */
      await row(5).waitFor()
      release()
      await button('Все').click()
      await row(2).waitFor()
      await until(() => new URL(page.url()).searchParams.get('client'), '')
      await page.reload()
      await row(2).waitFor()
    })

    test('own words for a search that found nothing, with the reset', async () => {
      await open('/tabs?search=такого-нет')
      await button('Показать все').waitFor()
      expect(await count('Ничего не нашлось')).toBe(0)
      await button('Показать все').click()
      await row(1).waitFor()
      await until(() => new URL(page.url()).searchParams.has('search'), false)
    })

    test('a column with `from` is there once the table is that wide, and the rest take its room', async () => {
      await open('/tabs', { width: 390, height: 700 })
      await row(1).waitFor()
      /* The table is measured before the first paint, which a script may get ahead of. */
      await until(headers, ['Номер'])
      expect(await row(1).locator('td').count()).toBe(1)
      expect(Math.abs(await gap())).toBeLessThanOrEqual(1)
      await page.setViewportSize({ width: 800, height: 700 })
      await until(headers, ['Номер', 'Клиент'])
      await until(() => row(1).locator('td').count(), 2)
      /* The fixed column keeps its width: the room of a column left out is counted again, not spread over all by the browser. */
      const inner = await scroller().evaluate((element) => element.clientWidth)
      const widths = () =>
        page.locator('th').evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)))
      await until(widths, [120, inner - 120])
      await page.setViewportSize({ width: 1280, height: 700 })
      await until(headers, ['Номер', 'Клиент', 'Сумма'])
      /* The table decides, not the window: a narrow panel on a wide screen leaves them out too. */
      await open('/tabs?narrow')
      await row(1).waitFor()
      await until(headers, ['Номер'])
    })

    test('the loading and the empty row span the columns that are left', async () => {
      const span = (slot: string) => page.locator(`td[data-slot="${slot}"]`).getAttribute('colspan')
      const release = hold()
      await open('/tabs', { width: 800, height: 700 })
      await until(() => span('loading'), '2')
      release()
      await row(1).waitFor()
      answer = nothing
      await button('Все').click()
      await page.locator('td[data-slot="empty"]').waitFor()
      expect(await span('empty')).toBe('2')
    })

    test('`isLoading` turns a spinner beside the table on the first load and on a late answer', async () => {
      const field = () => page.getByRole('textbox', { name: 'Поиск' })
      const spinner = () => field().locator('..').locator('.animate-spin').count()
      const release = hold()
      await open('/tabs')
      await until(spinner, 1)
      await field().pressSequentially('З-12')
      release()
      await row(1).waitFor()
      await until(spinner, 0)
      /* Typed, not sent yet: the spinner going off has not erased it. */
      expect(await field().inputValue()).toBe('З-12')
      await field().fill('')
      const again = hold()
      await button('Все').click()
      await until(spinner, 1)
      again()
      await row(2).waitFor()
      await until(spinner, 0)
    })
  })

  test('a phone: a word that fits its column stays whole, a longer one breaks inside it', async () => {
    await open('/words', { width: 390, height: 700 })
    const first = page.locator('tr[data-index="0"]')
    await first.waitFor()
    const { cut, spills } = await first.evaluate((found) => {
      const broken: string[] = []
      const past: number[] = []
      for (const cell of found.querySelectorAll('td')) {
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const word of node.textContent!.matchAll(/[\p{L}\p{N}]+/gu)) {
            const range = document.createRange()
            range.setStart(node, word.index)
            range.setEnd(node, word.index + word[0].length)
            if (new Set([...range.getClientRects()].map((part) => Math.round(part.top))).size > 1) broken.push(word[0])
          }
        }
        const text = document.createRange()
        text.selectNodeContents(cell)
        past.push(Math.round(text.getBoundingClientRect().right - cell.getBoundingClientRect().right))
      }
      return { cut: broken, spills: past }
    })
    expect(cut.filter((word) => /\p{Script=Cyrillic}/u.test(word))).toEqual([])
    /* The long code is cut, so the columns really are narrower than it, and nothing runs under the next one. */
    expect(cut).toContain('1234567890123456789012345678901234567890')
    expect(Math.max(...spills)).toBeLessThanOrEqual(0)
  })

  test('names and roles are what a screen reader hears', async () => {
    await open('/?search=12363')
    await says('Всего 1')
    expect(await region().ariaSnapshot()).toBe(`- region "Заказы":
  - table "Заказы":
    - caption: Заказы
    - rowgroup:
      - row "Выбрать все показанные Номер Клиент Статус Сумма":
        - columnheader "Выбрать все показанные":
          - checkbox "Выбрать все показанные"
        - columnheader "Номер":
          - button "Номер"
        - columnheader "Клиент":
          - button "Клиент"
        - columnheader "Статус"
        - columnheader "Сумма":
          - button "Сумма"
        - columnheader
      - row
    - rowgroup:
      - row "Выбрать строку 1 З-12363 Северный ветер Переписка Готов 94 678,5 Удалить З-12363":
        - cell "Выбрать строку 1":
          - checkbox "Выбрать строку 1"
        - cell "З-12363"
        - cell "Северный ветер Переписка":
          - text: Северный ветер
          - link "Переписка":
            - /url: /orders/12363?tab=chat
        - cell "Готов"
        - cell "94 678,5"
        - cell "Удалить З-12363":
          - button "Удалить З-12363"`)
  })

  test('a thousand rows do not go to the screen: the page holds only the visible ones and a margin', async () => {
    await open()
    await row(1).waitFor()
    await page.evaluate(async () => {
      while (list.rows.value.length < 1000) await list.loadMore()
    })
    await says('Показано 1 000 из 12 363')
    expect(await page.locator('tr[data-index]').count()).toBeLessThan(60)
  })

  /** A screenshot of a page that stopped changing: nothing loads or spins, every icon is drawn, and two frames in a row are alike. */
  async function stillScreenshot(): Promise<Buffer> {
    /* An icon is a mask from a `data:` URL: its rule is added after the icon mounts, and WebKit decodes it after the first frame asks. */
    await until(
      () =>
        page.evaluate(async () => {
          if (document.querySelector('[aria-busy="true"], .animate-spin')) return false
          const masks = [...document.querySelectorAll('.iconify')].map((icon) => getComputedStyle(icon).maskImage)
          if (masks.includes('none')) return false
          await document.fonts.ready
          await Promise.all(
            masks.map((mask) => {
              const image = new Image()
              image.src = mask.slice('url("'.length, -'")'.length)
              return image.decode()
            }),
          )
          return true
        }),
      true,
    )
    const frame = () => page.screenshot({ animations: 'disabled', caret: 'hide' })
    let last = await frame()
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const next = await frame()
      if (next.equals(last)) return next
      last = next
    }
    throw new Error('the page never stopped changing')
  }

  test('the build with `componentDetection` looks the same as without it', async () => {
    const screens: Record<string, () => Promise<unknown>> = {
      '/': () => checkbox('Выбрать строку 2').click(),
      '/?search=такого-нет&status=new': () => button('Сбросить поиск и фильтры').waitFor(),
      '/panel': () => row(13).waitFor(),
    }
    for (const [address, act] of Object.entries(screens)) {
      const looks: Buffer[] = []
      for (const name of ['usual', 'warning'] as const) {
        await open(address, { stand: await standOf(name) })
        await act()
        looks.push(await stillScreenshot())
      }
      expect(looks[0]!.equals(looks[1]!)).toBe(true)
    }
  }, 600_000)
})
