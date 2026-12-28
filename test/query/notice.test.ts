import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, Page, Route } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The read failure strip in a production build of a project that did not add it:
   the project only calls `createQueryClient` and renders the Nuxt UI header. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'tailwindcss'],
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

const ORDERS = ['Заказ 1', 'Заказ 2']
const MISSING = ['Не удалось загрузить данные', 'Это не значит, что их нет. Попробуем ещё раз сами.', 'Повторить']

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let page: Page
  let answer: (route: Route) => Promise<void>
  let reads: number
  let asked: string[]
  const rows = (title: string) => (route: Route) =>
    route.fulfill({ json: { data: [{ id: 1, title }], nextCursor: null, totalItems: 1 } })
  const say = (status: number) => (route: Route) =>
    status === 200
      ? route.fulfill({
          json: route.request().url().includes('limit=') ? ORDERS.map((label) => ({ value: label, label })) : ORDERS,
        })
      : route.fulfill({ status, json: { statusCode: status, message: 'Server Error' } })

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.context().close())

  async function open(path: string, first: typeof answer, width = 1280): Promise<void> {
    answer = first
    reads = 0
    asked = []
    const context = await browser.newContext({ viewport: { width, height: 800 } })
    page = await context.newPage()
    page.setDefaultTimeout(15_000)
    await page.clock.install()
    /* A pause with jitter: without the jitter the delays are known. */
    await page.addInitScript(() => {
      Math.random = () => 0.5
    })
    await page.route('**/api/orders*', (route) => {
      reads += 1
      asked.push(new URL(route.request().url()).search)
      return answer(route)
    })
    await page.goto(origin + path)
    await page.getByRole('heading').first().waitFor()
  }
  const strip = () => page.getByRole('alert')
  const askAgain = () => page.getByRole('button', { name: 'Повторить' }).click()
  async function show(isShown: boolean): Promise<void> {
    await page.evaluate(
      (state) => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      },
      isShown ? 'visible' : 'hidden',
    )
  }
  async function leave(): Promise<void> {
    await page.getByRole('link', { name: 'Дальше' }).click()
    await page.getByRole('heading', { name: 'Другая' }).waitFor()
  }
  /* We don't wait for the response: the test itself holds it. */
  const reread = () =>
    page.evaluate(() => {
      void Reflect.apply(Reflect.get(globalThis, 'reread'), undefined, [])
    })
  /* The page clock is advanced immediately, but the request it sent reaches us later. */
  async function pass(ms: number): Promise<void> {
    await page.clock.runFor(ms)
    await page.waitForTimeout(300)
  }
  const words = async () => (await strip().innerText()).split('\n').filter((line) => line.trim() !== '')
  /* The banner checks once a second: in this time it would have managed to appear twice. */
  async function expectNone(): Promise<void> {
    await page.waitForTimeout(2500)
    expect(await strip().count()).toBe(0)
  }

  test.each([
    ['сервер упал', say(500)],
    ['связь оборвалась', (route: Route) => route.abort('connectionreset')],
  ])('%s, страница молчит -> полоска под шапкой, «Повторить» возвращает данные', async (_name, broken) => {
    await open('/', broken, 390)
    await strip().waitFor()
    expect(await words()).toEqual(MISSING)
    const [header, box, button, body] = await Promise.all(
      [
        page.getByTestId('header'),
        strip(),
        page.getByRole('button', { name: 'Повторить' }),
        page.getByText('Заказы не найдены'),
      ].map(async (part) => (await part.boundingBox())!),
    )
    expect(box!.y).toBeGreaterThanOrEqual(header!.y + header!.height)
    expect(body!.y).toBeGreaterThanOrEqual(box!.y + box!.height)
    expect(button!.x + button!.width).toBeLessThan(390)

    answer = say(200)
    await page.getByRole('button', { name: 'Повторить' }).click()
    await page.getByText('Заказ 2').waitFor()
    await strip().waitFor({ state: 'detached' })
    expect(reads).toBe(2)
  })

  describe('ответа ещё нет', () => {
    const hang = () => new Promise<void>(() => {})

    test('сервер лежит при открытии -> сказано через три секунды, а не после всех повторов; ожил -> полоски нет', async () => {
      await open('/?retrying', say(503))
      await pass(1000)
      expect(await strip().count()).toBe(0)
      await pass(3000)
      expect(await words()).toEqual(MISSING)
      expect(reads).toBeLessThan(4)

      answer = say(200)
      await pass(8000)
      await page.getByText('Заказ 1').waitFor()
      await pass(1000)
      expect(await strip().count()).toBe(0)
    })

    test('отказ один, повтор ответил -> молчим', async () => {
      await open('/?retrying', say(503))
      answer = say(200)
      await pass(1000)
      await page.getByText('Заказ 1').waitFor()
      await pass(5000)
      expect(await strip().count()).toBe(0)
      expect(reads).toBe(2)
    })

    test('данные на экране, а обновление получает отказы -> сказано до конца повторов; ожил -> полоска уходит', async () => {
      await open('/?retrying', say(200))
      await page.getByText('Заказ 1').waitFor()
      answer = say(503)
      await reread()
      await pass(1000)
      expect(await strip().count()).toBe(0)
      await pass(4000)
      expect((await words())[0]).toStartWith('Данные не обновляются с ')
      expect(reads, 'повторы ещё идут').toBeLessThan(6)

      answer = say(200)
      await pass(8000)
      await strip().waitFor({ state: 'detached' })
    })

    test('обновление долго едет, но не отказывало -> молчим: данные на экране есть', async () => {
      await open('/', say(200))
      await page.getByText('Заказ 1').waitFor()
      answer = hang
      await reread()
      await pass(15_000)
      expect(await strip().count()).toBe(0)
    })

    test('сервер молчит десять секунд -> сказано; сами не прерываем, «Повторить» спрашивает заново', async () => {
      await open('/', hang)
      await pass(7000)
      expect(await strip().count()).toBe(0)
      await pass(5000)
      expect(await words()).toEqual(['Сервер отвечает дольше обычного', 'Ждём. Можно спросить ещё раз.', 'Повторить'])
      await pass(120_000)
      expect(reads).toBe(1)

      answer = say(200)
      await page.getByRole('button', { name: 'Повторить' }).click()
      await page.getByText('Заказ 1').waitFor()
      await pass(1000)
      expect(await strip().count()).toBe(0)
      expect(reads).toBe(2)
    })

    test('долгий ответ всё-таки пришёл -> полоска уходит сама', async () => {
      const { promise: isLet, resolve: letGo } = Promise.withResolvers<undefined>()
      await open('/', async (route) => {
        await isLet
        await say(200)(route)
      })
      await pass(12_000)
      await strip().waitFor()
      letGo(undefined)
      await page.getByText('Заказ 1').waitFor()
      await pass(1000)
      expect(await strip().count()).toBe(0)
      expect(reads).toBe(1)
    })

    test('«Повторить» нажали, пока чтение ждёт паузы между своими повторами, -> спросили сразу', async () => {
      await open('/?retrying', say(503))
      for (let step = 0; step < 3; step += 1) await pass(2000)
      await strip().waitFor()
      const before = reads
      answer = say(200)
      await askAgain()
      await page.waitForTimeout(500)
      expect(reads).toBe(before + 1)
      await page.getByText('Заказ 1').waitFor()
    })

    test('сервер молчит и на повтор -> второе нажатие спрашивает снова, а полоска остаётся', async () => {
      await open('/', hang)
      await pass(12_000)
      await askAgain()
      await pass(11_000)
      const seen = page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const watcher = new MutationObserver(() => {
              if (document.querySelector('[role="alert"]') === null) resolve(false)
            })
            watcher.observe(document.body, { childList: true, subtree: true })
            /* The page clock is stopped: the test itself does the waiting. */
            Object.assign(globalThis, { finish: () => resolve(true) })
          }),
      )
      await askAgain()
      await page.waitForTimeout(500)
      await page.evaluate(() => void Reflect.apply(Reflect.get(globalThis, 'finish'), undefined, []))
      expect(await seen, 'полоска не пропадала').toBe(true)
      expect(reads).toBe(3)
      expect((await words())[0]).toBe('Сервер отвечает дольше обычного')
    })

    test('нажали «Повторить», ушли на соседнюю вкладку и вернулись -> запрос жив, ответ на экране', async () => {
      const { promise: isLet, resolve: letGo } = Promise.withResolvers<undefined>()
      await open('/', async (route) => {
        if (reads === 1) return hang()
        await isLet
        await say(200)(route)
      })
      await pass(12_000)
      await askAgain()
      await pass(6000)
      await show(false)
      await show(true)
      await pass(1000)
      letGo(undefined)
      await page.getByText('Заказ 1').waitFor()
      expect(reads).toBe(2)
    })

    test('после отказа новый запрос замолчал -> прерываем сами, но не при возврате на вкладку', async () => {
      await open('/', say(500))
      await strip().waitFor()
      answer = hang
      await pass(32_000)
      expect(reads, 'спросили сами').toBe(2)
      await pass(20_000)
      await show(false)
      await show(true)
      await pass(1000)
      expect(reads).toBe(2)

      answer = say(200)
      await pass(45_000)
      await page.getByText('Заказ 1').waitFor()
      await strip().waitFor({ state: 'detached' })
      expect(reads).toBe(3)
    })

    test('одно чтение отказало, другое молчит -> «Повторить» спрашивает сразу о двух', async () => {
      await open('/?menu=asks', (route) => (route.request().url().endsWith('?menu') ? hang() : say(500)(route)))
      await strip().waitFor()
      await pass(12_000)
      const before = asked.length
      answer = say(200)
      await askAgain()
      await page.getByText('Заказ 1').waitFor()
      expect(asked.slice(before).toSorted()).toEqual(['', '?menu'])
      await pass(1000)
      expect(await strip().count()).toBe(0)
    })

    test('возврат на вкладку долгое чтение не прерывает', async () => {
      await open('/', hang)
      await pass(12_000)
      await strip().waitFor()
      await show(false)
      await pass(60_000)
      await show(true)
      await pass(1000)
      expect(reads).toBe(1)
      expect((await words())[0]).toBe('Сервер отвечает дольше обычного')
    })

    test('пока вкладка в фоне, никто не ждёт', async () => {
      await open('/', hang)
      await show(false)
      await pass(30_000)
      await show(true)
      await pass(6000)
      expect(await strip().count()).toBe(0)
      await pass(6000)
      await strip().waitFor()
    })

    test('страницу закрыли посреди чтения и открыли снова -> ждём сначала', async () => {
      await open('/', hang)
      await pass(9000)
      await leave()
      await page.getByRole('link', { name: 'Назад' }).click()
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await pass(7000)
      expect(reads).toBe(2)
      expect(await strip().count()).toBe(0)
      await pass(5000)
      await strip().waitFor()
    })

    test('прочитанное раньше есть, а экран ждёт свежего -> сказано; «Повторить» спрашивает заново', async () => {
      await open('/', say(200))
      await page.getByText('Заказ 1').waitFor()
      await leave()
      answer = hang
      await page.getByRole('link', { name: 'За свежими' }).click()
      await page.getByText('Ждём свежих').waitFor()
      await pass(7000)
      expect(await strip().count()).toBe(0)
      await pass(5000)
      expect((await words())[0]).toBe('Сервер отвечает дольше обычного')
      answer = say(200)
      await askAgain()
      await page.getByText('Заказ 1').waitFor()
      await strip().waitFor({ state: 'detached' })
      expect(reads).toBe(3)
    })

    test('ждёт неважное чтение -> молчим', async () => {
      await open('/?known', hang)
      await pass(15_000)
      expect(await strip().count()).toBe(0)
    })

    test('важное дождалось ответа, неважное ещё ждёт -> полоска уходит', async () => {
      const { promise: isLet, resolve: letGo } = Promise.withResolvers<undefined>()
      await open('/?known&menu=asks', async (route) => {
        if (!route.request().url().endsWith('?menu')) return hang()
        await isLet
        await say(200)(route)
      })
      await pass(12_000)
      await strip().waitFor()
      letGo(undefined)
      await strip().waitFor({ state: 'detached' })
    })
  })

  test('упала часть чтений, остальное на экране -> сказано про часть', async () => {
    await open('/?menu', say(500))
    await strip().waitFor()
    expect(await words()).toEqual(['Часть данных не загрузилась', ...MISSING.slice(1)])
  })

  test('удалось только неважное чтение (меню) -> для человека не загрузилось ничего', async () => {
    await open('/?menu&quiet', say(500))
    await strip().waitFor()
    expect(await words()).toEqual(MISSING)
  })

  test('повтор тоже упал -> полоска не мигает: ждёт ответа и остаётся', async () => {
    await open('/', say(500))
    await strip().waitFor()
    const { promise: isLet, resolve: letGo } = Promise.withResolvers<undefined>()
    answer = async (route) => {
      await isLet
      await say(500)(route)
    }
    const retry = page.getByRole('button', { name: 'Повторить' })
    await retry.click()
    await page.waitForTimeout(1500)
    expect(await words()).toEqual(MISSING)
    expect(await retry.isDisabled()).toBe(true)
    letGo(undefined)
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[role=alert] button')?.disabled)
    expect(await words()).toEqual(MISSING)
    expect(reads).toBe(2)
  })

  test('данные на экране есть, но не обновляются -> сказано, с какого времени; ожило само -> полоски нет', async () => {
    await open('/', say(200))
    await page.getByText('Заказ 1').waitFor()
    const time = () =>
      page.evaluate(() => new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }))
    const at = await time()
    answer = say(503)
    await reread()
    await strip().waitFor()
    expect(await words()).toEqual([`Данные не обновляются с ${at}`, 'Повторить'])
    expect(await page.getByText('Заказ 1').isVisible()).toBe(true)
    answer = say(200)
    await reread()
    await strip().waitFor({ state: 'detached' })
  })

  describe('сервер ожил, а сказать об этом некому', () => {
    test('полоска спрашивает сама и уходит; пока сервер лежит, паузы растут', async () => {
      await open('/', say(500))
      await strip().waitFor()
      await pass(20_000)
      expect(reads).toBe(1)
      const refused = page.waitForResponse('**/api/orders*')
      await pass(20_000)
      await refused
      await pass(1000)
      expect(reads).toBe(2)
      expect(await words()).toEqual(MISSING)
      await pass(40_000)
      expect(reads).toBe(2)
      answer = say(200)
      await page.clock.runFor(40_000)
      await page.getByText('Заказ 1').waitFor()
      await strip().waitFor({ state: 'detached' })
      expect(reads).toBe(3)
    })

    test.each(['visibilitychange', 'online'])('%s -> спросила сразу', async (event) => {
      await open('/', say(500))
      await strip().waitFor()
      await pass(10_000)
      expect(reads).toBe(1)
      answer = say(200)
      await page.evaluate((name) => (name === 'online' ? window : document).dispatchEvent(new Event(name)), event)
      await page.getByText('Заказ 1').waitFor()
      await strip().waitFor({ state: 'detached' })
    })

    /* The page speaks, the strip is silent, and nobody presses anything: it used to stay with its words for good. */
    test.each(['/?own', '/?known'])(
      '%s: the page has named the failure itself, or nobody -> it comes back all the same',
      async (path) => {
        await open(path, say(500))
        await pass(20_000)
        expect(reads).toBe(1)
        await pass(20_000)
        expect(reads).toBe(2)
        await pass(40_000)
        expect(reads).toBe(2)
        expect(await strip().count()).toBe(0)
        answer = say(200)
        await page.clock.runFor(40_000)
        await page.getByText('Заказ 1').waitFor()
        expect(reads).toBe(3)
        await pass(10 * 60_000)
        expect(reads).toBe(3)
      },
    )

    test('a read with a clock of its own is not asked for beside it', async () => {
      await open('/?own&polled', say(500))
      const counts: number[] = []
      for (let at = 0; at < 8; at += 1) {
        await pass(15_500)
        /* The clock is of the page, the answer is of the network. */
        await page.waitForTimeout(50)
        counts.push(reads)
      }
      expect(counts).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
    })

    test('the page has named it, the person comes back to the tab -> asked at once', async () => {
      await open('/?own', say(500))
      await page.getByText('Заказы не загрузились').waitFor()
      await pass(10_000)
      answer = say(200)
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await page.getByText('Заказ 1').waitFor()
    })

    test.each([403, 404])('a refusal on the merits (%d) is not asked about again', async (status) => {
      await open('/?own', say(status))
      await pass(10 * 60_000)
      expect(reads).toBe(1)
    })

    test('вкладка в фоне не спрашивает', async () => {
      await open('/', say(500))
      await strip().waitFor()
      await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden' }))
      await pass(10 * 60_000)
      expect(reads).toBe(1)
    })
  })

  test('второе чтение упало после осмотра -> «Повторить» спрашивает и его', async () => {
    const { promise: isLet, resolve: letGo } = Promise.withResolvers<undefined>()
    await open('/pair', async (route) => {
      if (route.request().url().includes('second')) await isLet
      await say(500)(route)
    })
    await strip().waitFor()
    /* The clock is stopped: there will be no next check. */
    await page.clock.pauseAt(new Date(Date.now() + 2000))
    const refused = page.waitForResponse('**/api/orders?second')
    letGo(undefined)
    await refused
    await page.waitForTimeout(300)

    answer = say(200)
    await page.getByRole('button', { name: 'Повторить' }).click()

    await page.getByText('чтений: 2').waitFor()
    await strip().waitFor({ state: 'detached' })
    expect(asked.toSorted()).toEqual(['?first', '?first', '?second', '?second'])
  })

  test('чтение повторяет кто-то другой -> полоска до ответа не пропадает', async () => {
    await open('/', say(500))
    await strip().waitFor()
    const { promise: isLet, resolve: letGo } = Promise.withResolvers<undefined>()
    answer = async (route) => {
      await isLet
      await say(500)(route)
    }
    const removals = await page.evaluateHandle(() => {
      const seen: string[] = []
      new MutationObserver((records) => {
        for (const { removedNodes } of records) {
          for (const node of removedNodes) {
            if (node instanceof Element && node.getAttribute('role') === 'alert') seen.push(node.textContent)
          }
        }
      }).observe(document.body, { childList: true, subtree: true })
      return seen
    })
    await reread()
    await page.waitForTimeout(2500)
    letGo(undefined)
    await page.waitForTimeout(1500)
    expect(reads).toBe(2)
    expect(await removals.jsonValue()).toEqual([])
    expect(await words()).toEqual(MISSING)
  })

  test('не пришло продолжение списка -> сказано про часть, «Повторить» просит его, а не начало', async () => {
    await open('/feed', say(200))
    await page.getByText('страниц: 1').waitFor()
    answer = say(500)
    await page.getByRole('button', { name: 'Ещё' }).click()
    await strip().waitFor()
    expect(await words()).toEqual(['Часть данных не загрузилась', ...MISSING.slice(1)])
    answer = say(200)
    await page.getByRole('button', { name: 'Повторить' }).click()
    await page.getByText('страниц: 2').waitFor()
    await strip().waitFor({ state: 'detached' })
    expect(asked).toEqual(['?page=1', '?page=2', '?page=2'])
  })

  test('у человека пропала сеть -> сервер ни при чём', async () => {
    await open('/', say(200))
    await page.getByText('Заказ 1').waitFor()
    answer = (route) => route.abort('internetdisconnected')
    await page.context().setOffline(true)
    await reread()
    await strip().waitFor()
    const [title, detail] = await words()
    expect(title).toStartWith('Данные не обновляются с ')
    expect(detail).toBe('Нет сети. Загрузим сами, когда она появится.')
  })

  test.each([404, 403])('отказ по делу (%d) -> полоски нет: повтор не поможет', async (status) => {
    await open('/', say(status))
    await expectNone()
  })

  test.each(['/?own', '/?own&wrapped', '/?own&described'])(
    'страница сказала о сбое сама -> второй раз не говорим: %s',
    async (path) => {
      await open(path, say(500))
      await page.getByText('Заказы не загрузились').waitFor()
      await expectNone()
    },
  )

  test('страница назвала сбой сама, и чтение спрашивают снова -> полоска не сменяет её слова своими по кругу', async () => {
    await open('/?retrying&own', say(503))
    for (let step = 0; step < 8; step += 1) await pass(2000)
    await page.getByText('Сервис недоступен').waitFor()
    await strip().waitFor({ state: 'detached' })
    const before = reads
    await reread()
    for (let step = 0; step < 4; step += 1) {
      await pass(2000)
      expect(await strip().count()).toBe(0)
    }
    expect(reads).toBeGreaterThan(before + 1)
  })

  test('чтение с `ownFailure` — забота страницы', async () => {
    await open('/?known', say(500))
    await expectNone()
  })

  test('то же чтение помечено у счётчика, но не у страницы -> полоска есть', async () => {
    await open('/?counter', say(500))
    await strip().waitFor()
    expect(await words()).toEqual(MISSING)
  })

  test('ушли со страницы -> полоски нет', async () => {
    await open('/', say(500))
    await strip().waitFor()
    await leave()
    await expectNone()
  })

  test('тихое обновление таблицы упало -> сказано, с какого времени строки старые; «Повторить» догоняет', async () => {
    await open('/table', rows('прежняя'))
    await page.getByText('прежняя').waitFor()
    await pass(1000)
    expect(await strip().count()).toBe(0)

    answer = say(500)
    await page.evaluate(() => Reflect.apply(Reflect.get(globalThis, 'refreshTable'), undefined, []))
    await pass(1000)
    const [title, action] = await words()
    expect(title).toStartWith('Данные не обновляются с ')
    expect(action).toBe('Повторить')
    expect(await page.getByText('прежняя').isVisible()).toBe(true)

    answer = rows('новая')
    await page.getByRole('button', { name: 'Повторить' }).click()
    await page.getByText('новая').waitFor()
    await strip().waitFor({ state: 'detached' })
  })

  test('таблица не загрузилась и молчит -> говорит полоска, «Повторить» её загружает', async () => {
    await open('/table', say(500))
    await strip().waitFor()
    expect(await words()).toEqual(MISSING)
    answer = rows('строка')
    await askAgain()
    await page.getByText('строка').waitFor()
    await strip().waitFor({ state: 'detached' })
  })

  test('the table asks again by itself -> the strip does not wait for it to give up', async () => {
    await open('/table', say(503))
    await pass(1500)
    expect(await strip().count()).toBe(0)
    await pass(2500)
    expect(await words()).toEqual(MISSING)

    answer = () => new Promise<void>(() => {})
    await askAgain()
    await pass(2500)
    expect(await words(), 'the words stay until the answer').toEqual(MISSING)
    answer = rows('строка')
    await askAgain()
    await page.getByText('строка').waitFor()
    await strip().waitFor({ state: 'detached' })
  })

  test('a quiet page, the table refreshes and is refused -> said while it still asks by itself', async () => {
    await open('/table', rows('строка'))
    await page.getByText('строка').waitFor()
    await pass(5000)
    answer = say(503)
    await page.evaluate(() => {
      void Reflect.apply(Reflect.get(globalThis, 'refreshTable'), undefined, [])
    })
    /* The clock outruns the network: the first refusal has to arrive. */
    await pass(100)
    await pass(4500)
    /* `words()` would wait until the read gives up. */
    expect(await strip().count()).toBe(1)
    expect((await words())[0]).toStartWith('Данные не обновляются с ')
  })

  test('the server is silent about the table -> said in ten seconds, «Повторить» asks anew', async () => {
    await open('/table', () => new Promise<void>(() => {}))
    await pass(8000)
    expect(await strip().count()).toBe(0)
    await pass(3000)
    expect(await words()).toEqual(['Сервер отвечает дольше обычного', 'Ждём. Можно спросить ещё раз.', 'Повторить'])
    answer = rows('строка')
    await askAgain()
    await page.getByText('строка').waitFor()
    await strip().waitFor({ state: 'detached' })
    expect(reads).toBe(2)
  })

  test('таблица назвала сбой сама -> второй раз не говорим', async () => {
    await open('/table?own', say(500))
    await page.getByText('Таблица не загрузилась').waitFor()
    await expectNone()
  })

  describe('селект читает мимо vue-query', () => {
    /* Nuxt UI writes the words «нет данных» above the list itself, outside its role. */
    const listLines = async (): Promise<string[]> => {
      const text = await page.locator('[data-slot="content"][data-state="open"]').last().innerText()
      return text.split('\n').filter((line) => line.trim() !== '')
    }

    test('выдача упала -> полоска та же, «Повторить» читает список заново', async () => {
      await open('/form', say(500))
      await strip().waitFor()
      expect(await words()).toEqual(MISSING)
      answer = say(200)
      await page.getByRole('button', { name: 'Повторить' }).click()
      await page.getByText('вариантов: 2').waitFor()
      await strip().waitFor({ state: 'detached' })
      expect(reads).toBe(2)
    })

    test('окно селекта закрыли -> полоска ушла; закрытое и не спрашивает', async () => {
      await open('/form?closed', say(500))
      await expectNone()
      expect(reads).toBe(0)
      const toggle = page.getByRole('button', { name: 'Окно' })
      await toggle.click()
      await strip().waitFor()
      await toggle.click()
      await strip().waitFor({ state: 'detached' })
    })

    test('в окне сбой назван самим списком; «Повторить» нажимается с клавиатуры и ничего не выбирает', async () => {
      await open('/window', say(500))
      const field = page.getByLabel('Получатель')
      await field.click()
      const list = page.getByRole('listbox')
      await list.getByText('Не удалось загрузить список').waitFor()
      expect(await listLines()).toEqual(['Не удалось загрузить список', 'Повторить'])
      expect(await field.innerText()).toBe('Не выбран')

      answer = say(200)
      await page.getByRole('option', { name: 'Повторить', selected: false }).waitFor()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await page.getByRole('option', { name: 'Заказ 2' }).waitFor()
      expect(await list.getByText('Не удалось загрузить список').count()).toBe(0)
      expect(await field.innerText()).toBe('Не выбран')
      expect(reads).toBe(2)
    })

    test('ответа ещё нет: «Загрузка…» и в списке, и в поле, где значение уже выбрано', async () => {
      await open('/window?payee=9', () => new Promise<void>(() => {}))
      const field = page.getByLabel('Получатель')
      await field.getByText('Загрузка…').waitFor()
      await field.click()
      const list = page.getByRole('listbox')
      await list.getByText('Загрузка…').first().waitFor()
      expect(await listLines()).toEqual(['Загрузка…', 'Загрузка…'])
    })

    test('пустое поле, ответа ещё нет -> только «Загрузка…», и её не выбрать', async () => {
      await open('/window', () => new Promise<void>(() => {}))
      const field = page.getByLabel('Получатель')
      await field.click()
      const row = page.getByRole('listbox').getByText('Загрузка…')
      await row.waitFor()
      expect(await listLines()).toEqual(['Загрузка…'])
      const { x, y } = (await row.boundingBox())!
      await page.mouse.click(x + 10, y + 5)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      expect([await listLines(), await field.innerText()]).toEqual([['Загрузка…'], 'Не выбран'])
    })

    test('the answer comes into an open list -> Enter takes its first option', async () => {
      const { promise: isAnswered, resolve: release } = Promise.withResolvers<undefined>()
      await open('/window', async (route) => {
        await isAnswered
        await say(200)(route)
      })
      const field = page.getByLabel('Получатель')
      await field.click()
      await page.getByRole('listbox').getByText('Загрузка…').waitFor()
      release(undefined)
      await page.getByRole('option', { name: 'Заказ 1' }).waitFor()
      await page.keyboard.press('Enter')
      await field.getByText('Заказ 1').waitFor()
    })

    test('нет прав на список -> сказано одно это', async () => {
      await open('/window', say(403))
      await page.getByLabel('Получатель').click()
      await page.getByRole('listbox').getByText('Нет доступа к списку').waitFor()
      expect(await listLines()).toEqual(['Нет доступа к списку'])
    })

    test.each(['щелчок', 'Enter'])('второй %s по «Повторить» чужого варианта не выбирает', async (how) => {
      await open('/window', say(500))
      const field = page.getByLabel('Получатель')
      await field.click()
      const retry = page.getByRole('option', { name: 'Повторить' })
      await retry.waitFor()
      const { x, y, width, height } = (await retry.boundingBox())!
      answer = say(200)
      if (how === 'Enter') await page.keyboard.press('ArrowDown')
      for (let press = 0; press < 2; press += 1) {
        if (how === 'Enter') await page.keyboard.press('Enter')
        else await page.mouse.click(x + width / 2, y + height / 2)
        await page.waitForTimeout(250)
      }
      await page.getByRole('option', { name: 'Заказ 2' }).waitFor()
      expect(await field.innerText()).toBe('Не выбран')

      /* The row is gone, the keyboard works, and the first option is highlighted. */
      await page.keyboard.press('Enter')
      await field.getByText('Заказ 1').waitFor()
    })

    test.each([
      ['страница скажет сама', '/form?own', 500],
      ['отказ по делу', '/form', 403],
    ])('%s -> полоски нет', async (_name, path, status) => {
      await open(path, say(status))
      await expectNone()
      expect(reads).toBe(1)
    })
  })

  test('две шапки -> полоска одна, в первой видимой', async () => {
    await open('/two', say(500))
    await strip().waitFor()
    expect(await strip().count()).toBe(1)
    expect(await page.getByTestId('list').getByRole('alert').count()).toBe(1)
    await page.setViewportSize({ width: 390, height: 800 })
    await page.getByTestId('card').getByRole('alert').waitFor()
    await page.waitForTimeout(1500)
    expect(await strip().count()).toBe(1)
  })
})
