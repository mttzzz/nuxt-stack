import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, Page, Route } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* Полоска о сбое чтения в прод-сборке проекта, который её не ставил: он только зовёт `createQueryClient` и рисует шапку Nuxt UI. */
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
const MISSING = ['Не удалось загрузить данные', 'Сервер не ответил. Это не значит, что их нет.', 'Повторить']

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let page: Page
  let answer: (route: Route) => Promise<void>
  let reads: number
  const say = (status: number) => (route: Route) =>
    status === 200
      ? route.fulfill({ json: ORDERS })
      : route.fulfill({ status, json: { statusCode: status, message: 'Server Error' } })

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => page.context().close())

  async function open(path: string, first: typeof answer, width = 1280): Promise<void> {
    answer = first
    reads = 0
    const context = await browser.newContext({ viewport: { width, height: 800 } })
    page = await context.newPage()
    page.setDefaultTimeout(15_000)
    await page.route('**/api/orders', (route) => {
      reads += 1
      return answer(route)
    })
    await page.goto(origin + path)
    await page.getByRole('heading').first().waitFor()
  }
  const strip = () => page.getByRole('alert')
  const words = async () => (await strip().innerText()).split('\n').filter((line) => line.trim() !== '')
  /* Полоска смотрит раз в секунду: за это время она успела бы встать дважды. */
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
    const reread = () => page.evaluate(() => Reflect.apply(Reflect.get(globalThis, 'reread'), undefined, []))
    answer = say(503)
    await reread()
    await strip().waitFor()
    expect(await words()).toEqual([`Данные не обновляются с ${at}`, 'Повторить'])
    expect(await page.getByText('Заказ 1').isVisible()).toBe(true)
    answer = say(200)
    await reread()
    await strip().waitFor({ state: 'detached' })
  })

  test.each([404, 403])('отказ по делу (%d) -> полоски нет: повтор не поможет', async (status) => {
    await open('/', say(status))
    await expectNone()
  })

  test('страница сказала о сбое сама -> второй раз не говорим', async () => {
    await open('/?own', say(500))
    await page.getByText('Заказы не загрузились').waitFor()
    await expectNone()
  })

  test('чтение с `ownFailure` — забота страницы', async () => {
    await open('/?known', say(500))
    await expectNone()
  })

  test('ушли со страницы -> полоски нет', async () => {
    await open('/', say(500))
    await strip().waitFor()
    await page.getByRole('link', { name: 'Дальше' }).click()
    await page.getByRole('heading', { name: 'Другая' }).waitFor()
    await expectNone()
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
