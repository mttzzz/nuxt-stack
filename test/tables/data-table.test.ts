import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, Locator, Page, Route } from 'playwright-core'

import type { List } from '../../src/tables/index.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* Таблица списка в сборке проекта на Nuxt UI, который ни её классов, ни того, из чего она собрана, нигде не называет. Сборок две: обычная, с
   `componentDetection`, и без него, зато с предупреждениями Vue. Каждый движок смотрит свою, а что вид у них один — сверяет последний тест. */
setDefaultTimeout(60_000)

type Order = { id: number; number: string; amount: number; client: string }
/* Глобал страницы: им пользуется только код внутри `page.evaluate`. */
declare const list: List<Order>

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
    { width = 1280, height = 800, hasTouch = false, stand = own, clock = false } = {},
  ): Promise<void> {
    await context?.close()
    context = await browser.newContext({
      viewport: { width, height },
      hasTouch,
      /* Свои заказы у каждого открытия: новые и удалённые соседям не видны. */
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
      /* О самом отказе сервера браузер пишет сам. */
      const isRefusal = message.location().url.includes('/api/orders')
      if (['error', 'warning'].includes(message.type()) && !isRefusal) noise.push(message.text())
    })
    page.on('pageerror', (error) => noise.push(error.message))
    page.on('request', (request) => {
      if (/_nuxt_icon|iconify/u.test(request.url())) noise.push(`значок из сети: ${request.url()}`)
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

  /** Дождаться значения; не дождались — сравнение покажет, что там. */
  async function until(read: () => unknown, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Bun.deepEquals(await read(), expected, true)) return
      await page.waitForTimeout(50)
    }
    expect(await read()).toEqual(expected)
  }

  /** Придержать ответы на запросы, у которых в адресе есть `part`, пока тест не отпустит. */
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
  /** Листать до конца, пока внизу не появится нужное: высоту невиденных строк таблица прикидывает, и конец отъезжает. */
  const scrollUntil = (isDone: (footer: string) => boolean) =>
    until(async () => {
      await scrollTo(1_000_000)
      return isDone(await page.getByRole('status').first().innerText())
    }, true)
  const loadRows = (wanted: number) =>
    scrollUntil((footer) => Number(/Показано (?<rows>\d+) из/u.exec(footer)?.groups?.rows) >= wanted)

  /** Какая строка по счёту, где стоит и на ней ли фокус; нет на экране — ничего. */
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

  /** Поставить строку посреди экрана и дождаться, пока прокрутка и догрузка улягутся. */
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

  describe('состояния', () => {
    test('первая загрузка — полоса, а не «пусто»; затем строки и счёт', async () => {
      const release = hold()
      await open()
      await page.locator('table[aria-busy="true"]').waitFor()
      expect(await page.locator('tbody').innerText()).toBe('')
      release()
      await says('Показано 50 из 12 363')
      expect(await table().getAttribute('aria-busy')).toBeNull()
    })

    test('пусто — слова страницы, сбрасывать нечего', async () => {
      answer = nothing
      await open()
      await says('Заказов пока нет')
      expect(await page.locator('tbody').getByRole('button').count()).toBe(0)
      expect(await count('Не удалось')).toBe(0)
    })

    test('пусто из-за поиска и фильтра — сказано, и кнопка снимает их', async () => {
      await open('/?search=такого-нет&status=new')
      await says('Ничего не нашлось')
      expect(await count('Заказов пока нет')).toBe(0)
      await button('Сбросить поиск и фильтры').click()
      await says('Показано 50 из 12 363')
      await until(() => /search|status/u.test(new URL(page.url()).search), false)
    })

    test('фильтр, стоящий с самого начала, снимается тоже; без него — слот страницы', async () => {
      await open('/panel?of=Никто')
      await button('Сбросить поиск и фильтры').click()
      await button('Создать заказ').waitFor()
    })

    test('отказ назван словами сервера вместо «пусто», «Повторить» возвращает строки', async () => {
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

    test('отказ на новую выборку: прежние строки за ответ себя не выдают', async () => {
      await open()
      await row(1).waitFor()
      answer = denied
      await button('Номер').click()
      await says('Не удалось загрузить')
      expect(await page.locator('tr[data-index]').count()).toBe(0)
    })

    test('ответ задержался — прежние строки бледнеют, но открываются; быстрому ответу бледнеть не с чего', async () => {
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

    test('пустой ответ, пока едет следующий, не меняет слов', async () => {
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

    test('следующая страница отказала: строки целы, сама не повторяется, «Повторить» продолжает', async () => {
      await open()
      answer = (route) => (route.request().url().includes('cursor=100') ? denied(route) : pass(route))
      await scrollUntil((footer) => footer.includes('Не удалось загрузить дальше. Заказы временно недоступны'))
      await scrollTo(0)
      await scrollTo(1_000_000)
      await row(100).waitFor()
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
      await scrollTo(1_000_000)
      await row(100).waitFor()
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

    test('показаны все — «Всего»', async () => {
      await open('/?search=З-1236')
      await says('Всего 4')
    })
  })

  describe('выбор', () => {
    const sum = (...ids: number[]) =>
      ids.reduce((total, id) => total + (((id - 1) * 7919) % 100_000) + 0.5, 0).toLocaleString('ru')
    const chosen = (text: string) =>
      page
        .getByRole('status')
        .filter({ hasText: `Выбрано ${text}` })
        .waitFor()

    test('переживает догрузку, порядок и поиск, а сумма знает и ушедшие строки', async () => {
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
      /* Своя правка строки меняет и сумму. */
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

    test('«Выбрать все» — показанные; догрузились ещё — уже не все', async () => {
      await open()
      const all = checkbox('Выбрать все показанные')
      await all.click()
      await chosen('50')
      /* Третья страница не придёт: число строк под галочкой не меняется. */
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

    test('промах мимо галочки в её ячейке отмечает строку, а не открывает', async () => {
      await open()
      await row(2)
        .locator('td')
        .first()
        .click({ position: { x: 3, y: 3 } })
      await chosen('1')
      expect(path()).toBe('/')
    })

    test('строке идти некуда — её отмечают щелчок и пробел', async () => {
      await open('/pick')
      await row(3).click()
      await chosen('1')
      expect(await row(3).getByRole('checkbox').isChecked()).toBe(true)
      await row(4).focus()
      await page.keyboard.press('Space')
      await chosen('2')
    })
  })

  describe('щелчок по строке', () => {
    const client = (id: number) => row(id).getByText('Ромашка')
    async function newTab(act: () => Promise<void>): Promise<string> {
      const [opened] = await Promise.all([context!.waitForEvent('page'), act()])
      await opened.waitForURL((url) => url.pathname !== '/' && url.protocol !== 'about:')
      const { pathname, search } = new URL(opened.url())
      return `${pathname}${search}`
    }

    test('открывает страницу, с клавиатуры тоже', async () => {
      await open()
      await client(1).click()
      await page.getByRole('heading', { name: 'Заказ 1' }).waitFor()
      await open()
      await row(2).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('heading', { name: 'Заказ 2' }).waitFor()
    })

    test('колесо и Ctrl открывают новую вкладку, эта остаётся', async () => {
      await open()
      expect(await newTab(() => client(1).click({ button: 'middle' }))).toBe('/orders/1')
      expect(await newTab(() => client(5).click({ modifiers: ['Control'] }))).toBe('/orders/5')
      expect(path()).toBe('/')
      expect(context!.pages()).toHaveLength(3)
    })

    test('выделение текста строку не открывает', async () => {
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

    test('ссылка и кнопка внутри строки — сами по себе', async () => {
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

    test('вместо страницы — панель', async () => {
      await open('/panel')
      await row(13).click()
      await page.getByRole('dialog', { name: numberOf(13) }).waitFor()
      expect(path()).toBe('/panel')
    })

    test('палец', async () => {
      await open('/', { width: 390, height: 700, hasTouch: true })
      await row(3).getByText(numberOf(3)).tap()
      await page.getByRole('heading', { name: 'Заказ 3' }).waitFor()
    })
  })

  describe('место в списке', () => {
    /** Открыть строку третьей страницы. Под 150-й, последней на ней, на экране стояла уже четвёртая. */
    async function openDeep(id = 150) {
      await open()
      await loadRows(200)
      const left = await show(id)
      await row(id).getByText(numberOf(id)).click()
      await page.getByRole('heading', { name: `Заказ ${id}` }).waitFor()
      /* У страницы строки свой список: место прежнего он не занимает. */
      await page.locator('tr[data-index]').first().waitFor()
      return { ...left, isFocused: true }
    }
    const isBusy = () => table().getAttribute('aria-busy')
    /** Страница с этим курсором ещё едет: стоит бледное начало списка, а не то, что успело приехать. */
    async function expectWaiting(cursor: string): Promise<void> {
      await until(() => asked.at(-1)?.searchParams.get('cursor'), cursor)
      expect([await isBusy(), await scrolled()]).toEqual(['true', 0])
    }

    test('«Назад» возвращает к той же строке, хоть она и на третьей странице; «Вперёд» и снова «Назад» — тоже', async () => {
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

    test('пока смотрели, сверху встали новые, — строка та же, хоть и ушла на следующую страницу', async () => {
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

    test('строки больше нет — на её месте следующая', async () => {
      const left = await openDeep()
      await page.evaluate(() => fetch('/api/orders/150', { method: 'DELETE' }))
      await page.goBack()
      await until(() => placeOf(151), left)
    })

    test('ссылка и F5 открывают список с начала', async () => {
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

    test('«Назад» — и сразу в поиск: опоздавшая строка фокуса не уводит', async () => {
      await openDeep()
      const release = hold()
      await page.goBack()
      await page.getByRole('textbox', { name: 'Поиск' }).click()
      release()
      await until(isBusy, null)
      await page.keyboard.type('З-1236')
      await page.keyboard.press('Enter')
      await says('Всего 4')
    })

    test('новые строки ждут под кнопкой, а те, что на экране, стоят', async () => {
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

    test('«Наверх» — только в глубине', async () => {
      await open()
      await row(1).waitFor()
      expect(await button('Наверх').count()).toBe(0)
      await scrollTo(1000)
      await button('Наверх').click()
      await until(scrolled, 0)
      await until(() => button('Наверх').count(), 0)
    })
  })

  describe('раскладка', () => {
    const widths = () =>
      page.locator('th').evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)))
    const LONG = 'Оченьдлинноеназваниебезединогопробела'.repeat(8)

    test('колонки: своя ширина, остаток по долям; ни догрузка, ни длинное слово их не двигают', async () => {
      await open()
      await row(1).waitFor()
      const inner = await scroller().evaluate((element) => element.clientWidth)
      const rest = inner - (48 + 120 + 180 + 110 + 130 + 64)
      const expected = [48, 120, 180 + rest * 0.75, 110 + rest * 0.25, 130, 64]
      const before = await widths()
      for (const [index, width] of before.entries()) expect(Math.abs(width - expected[index]!)).toBeLessThanOrEqual(1)
      await page.evaluate((word) => list.updateRow(() => true, { client: word, number: word }), LONG)
      const client = page.locator('tr[data-index="0"] td', { hasText: 'Переписка' })
      /* Насколько текст вылез из своей ячейки на соседнюю. */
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

    test('ширина окна сменилась — прокрутка на месте', async () => {
      await open()
      await show(30)
      const before = await scrolled()
      const wide = await widths()
      await page.setViewportSize({ width: 1000, height: 800 })
      await until(async () => (await widths())[2]! < wide[2]!, true)
      expect(Math.abs((await scrolled()) - before)).toBeLessThan(300)
      await row(30).waitFor()
    })

    test('телефон: колонки не уже своего предела, вбок листается таблица, а не страница', async () => {
      await open('/', { width: 390, height: 700 })
      await row(1).waitFor()
      expect(await widths()).toEqual([48, 120, 180, 110, 130, 64])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      const footer = (await page.getByText('Показано 50 из 12 363').boundingBox())!
      expect(footer.y + footer.height).toBeLessThanOrEqual(700)
    })

    test('телефон: слова и кнопки вместо строк — на экране, а не за краем широкой таблицы', async () => {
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

    test('страница не дала высоты — таблица листается сама, не выше экрана', async () => {
      await open('/pick', { height: 500 })
      await row(1).waitFor()
      expect(await scroller().evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(500)
      await loadRows(100)
    })

    test('своё у страницы: цвет строки, раскрытая строка, класс ячейки, которую переносить нельзя', async () => {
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
      await until(() => new URL(page.url()).searchParams.has('sortBy'), true)
      expect(asked.map((url) => url.searchParams.get('client'))).toEqual(['Ромашка'])
      expect(new URL(page.url()).searchParams.has('client')).toBe(false)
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
      expect(new URL(page.url()).searchParams.has('search')).toBe(false)
    })

    test('a column with `from` is there once the table is that wide, and the rest take its room', async () => {
      await open('/tabs', { width: 390, height: 700 })
      await row(1).waitFor()
      expect(await headers()).toEqual(['Номер'])
      expect(await row(1).locator('td').count()).toBe(1)
      expect(Math.abs(await gap())).toBeLessThanOrEqual(1)
      await page.setViewportSize({ width: 800, height: 700 })
      await until(headers, ['Номер', 'Клиент'])
      await until(() => row(1).locator('td').count(), 2)
      await page.setViewportSize({ width: 1280, height: 700 })
      await until(headers, ['Номер', 'Клиент', 'Сумма'])
      /* The table decides, not the window: a narrow panel on a wide screen leaves them out too. */
      await open('/tabs?narrow')
      await row(1).waitFor()
      expect(await headers()).toEqual(['Номер'])
    })

    test('the loading and the empty row span the columns that are left', async () => {
      const span = (slot: string) => page.locator(`td[data-slot="${slot}"]`).getAttribute('colspan')
      const release = hold()
      await open('/tabs', { width: 800, height: 700 })
      expect(await span('loading')).toBe('2')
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

  test('имена и роли — те, что слышит диктор', async () => {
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

  test('тысяча строк на экран не ложится: в странице только видимые и запас', async () => {
    await open()
    await row(1).waitFor()
    await page.evaluate(async () => {
      while (list.rows.value.length < 1000) await list.loadMore()
    })
    await says('Показано 1 000 из 12 363')
    expect(await page.locator('tr[data-index]').count()).toBeLessThan(60)
  })

  test('сборка с `componentDetection` выглядит так же, как без него', async () => {
    const screens: Record<string, () => Promise<unknown>> = {
      '/': () => checkbox('Выбрать строку 2').click(),
      '/?search=такого-нет&status=new': () => button('Сбросить поиск и фильтры').waitFor(),
      '/panel': () => row(13).waitFor(),
    }
    for (const [address, act] of Object.entries(screens)) {
      const looks: unknown[] = []
      for (const name of ['usual', 'warning'] as const) {
        await open(address, { stand: await standOf(name) })
        await act()
        looks.push(Bun.hash(await page.screenshot({ animations: 'disabled', caret: 'hide' })))
      }
      expect(looks[0]).toBe(looks[1])
    }
  }, 600_000)
})
