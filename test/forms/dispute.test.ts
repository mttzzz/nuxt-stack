import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The dispute row in a production build of a Nuxt UI project that has configured nothing for it. edit-form.test.ts
   checks when there is a dispute and what is in it; this file checks what the user sees. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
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

const call = (page: Page, name: string, changes: object = {}): Promise<void> =>
  page.evaluate(
    ([own, next]) => {
      const change: unknown = Reflect.get(globalThis, own)
      if (typeof change === 'function') change(next)
    },
    [name, changes] as const,
  )
const colleague = (page: Page, changes: object): Promise<void> => call(page, 'colleague', changes)

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let page: Page
  const problems: string[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await page.context().close()
    expect(problems.splice(0)).toEqual([])
  })

  async function open(width = 900): Promise<void> {
    const context = await browser.newContext({ viewport: { width, height: 700 } })
    page = await context.newPage()
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) problems.push(message.text())
    })
    await page.goto(origin)
    await page.getByLabel('Телефон').waitFor()
  }
  const lines = () => page.getByRole('status').filter({ has: page.getByRole('button') })

  test('новый вариант — под своим полем, «Взять» и «Вернуть мой» меняют само поле', async () => {
    await open()
    const phone = page.getByLabel('Телефон')
    await phone.fill('200')
    expect(await lines().count()).toBe(0)

    await colleague(page, { phone: '300', note: 'чужая' })
    await lines().first().waitFor()
    expect(await lines().allInnerTexts()).toEqual([expect.stringMatching(/^Новый вариант: 300\s+Взять$/u)])
    expect(await page.getByLabel('Заметка').inputValue()).toBe('чужая')

    await page.getByRole('button', { name: 'Взять' }).click()
    expect(await phone.inputValue()).toBe('300')
    await page.getByRole('button', { name: 'Вернуть мой' }).click()
    expect(await phone.inputValue()).toBe('200')

    await page.getByRole('button', { name: 'Сохранить' }).click()
    await page.getByText('Сохранено').waitFor()
    expect(await lines().count()).toBe(0)
  })

  test('у списка — название, у очищенного — «пусто», у поля без слов — новое в самом поле', async () => {
    await open()
    await page.getByLabel('Ответственный').click()
    await page.getByRole('option', { name: 'Борис' }).click()
    await page.getByLabel('Телефон').fill('200')
    await page.getByLabel('Описание').fill('моё')
    await colleague(page, { owner: 3, phone: '', about: 'чужое' })
    await lines().nth(2).waitFor()
    expect(await lines().allInnerTexts()).toEqual([
      expect.stringContaining('Новый вариант: пусто'),
      expect.stringContaining('Новый вариант: Вера'),
      expect.stringContaining('Это поле изменили, пока вы правили'),
    ])
    await page.getByRole('button', { name: 'Показать новый' }).click()
    expect(await page.getByLabel('Описание').inputValue()).toBe('чужое')
  })

  test('отказ прокручивает к спору: кнопка бывает экраном ниже', async () => {
    await open()
    await page.getByLabel('Телефон').fill('200')
    await page.getByRole('button', { name: 'Сохранить' }).scrollIntoViewIfNeeded()
    await colleague(page, { phone: '300' })
    await page.getByRole('button', { name: 'Сохранить' }).click()
    await page.getByText('показан под полем').waitFor()
    await page.waitForFunction(() => {
      const box = document.querySelector('[role="status"] button')?.getBoundingClientRect()
      return box !== undefined && box.top >= 0 && box.bottom <= innerHeight
    })
  })

  test('узкий телефон и длинный текст: вширь ничего не вылезает, строка не выше четырёх строк, кнопка на месте', async () => {
    await open(320)
    await page.getByLabel('Заметка').fill('моё')
    await colleague(page, { note: `${'длинное'.repeat(20)}\n${'слово '.repeat(200)}` })
    await lines().first().waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    const line = (await lines().first().boundingBox())!
    expect(line.height).toBeLessThan(130)
    const button = (await page.getByRole('button', { name: 'Взять' }).boundingBox())!
    expect(button.x + button.width).toBeLessThanOrEqual(line.x + line.width)
    expect(button.y).toBeGreaterThanOrEqual(line.y)
  })

  test('три поля в ряд на телефоне: кнопка уходит под слова, а не рвёт их по буквам', async () => {
    await open(320)
    await page.addStyleTag({ content: 'main > * { max-width: 90px }' })
    await page.getByLabel('Телефон').fill('200')
    await colleague(page, { phone: '300' })
    const words = page.getByText('Новый вариант: 300')
    await words.waitFor()
    const [text, button] = [
      (await words.boundingBox())!,
      (await page.getByRole('button', { name: 'Взять' }).boundingBox())!,
    ]
    expect(text.width).toBeGreaterThan(60)
    expect(button.y).toBeGreaterThanOrEqual(text.y + text.height)
    /* One word per line, no more: «Новый», «вариант:», «300». */
    expect(text.height).toBeLessThan(80)
  })

  describe('a number is given to the form only when the person leaves its field', () => {
    const type = async (label: string, text: string) => {
      const field = page.getByRole('spinbutton', { name: label })
      await field.selectText()
      await field.pressSequentially(text)
      return field
    }
    const LINE = [expect.stringMatching(/^Новый вариант: 300\s+Взять$/u)]

    test('what is being typed stays, and once left the field is disputed like any other', async () => {
      await open()
      const price = await type('Цена', '2')
      await colleague(page, { price: 300, note: 'чужая' })
      await page.waitForTimeout(100)
      await price.pressSequentially('5')
      expect(await price.inputValue()).toBe('25')
      expect(await lines().count()).toBe(0)

      await price.press('Tab')
      await lines().first().waitFor()
      expect(await lines().allInnerTexts()).toEqual(LINE)
      expect(await price.inputValue()).toBe('25')
      expect(await page.getByLabel('Заметка').inputValue()).toBe('чужая')
      await page.getByRole('button', { name: 'Взять' }).click()
      expect(await price.inputValue()).toBe('300')
      await page.getByRole('button', { name: 'Вернуть мой' }).click()
      expect(await price.inputValue()).toBe('25')
    })

    test('the same in a field that had no number', async () => {
      await open()
      const discount = await type('Скидка', '25')
      await colleague(page, { discount: 300 })
      await page.waitForTimeout(100)
      /* By a script, as a window that closes does: nothing runs between the handlers of the event. */
      await discount.evaluate((field) => field.blur())
      await lines().first().waitFor()
      expect(await lines().allInnerTexts()).toEqual(LINE)
      expect(await discount.inputValue()).toBe('25')
    })

    test('a cursor in the field holds nothing back, and a number typed and taken back gives way to the new one', async () => {
      await open()
      const price = page.getByRole('spinbutton', { name: 'Цена' })
      await price.click()
      await colleague(page, { price: 200 })
      await page.waitForTimeout(100)
      expect(await price.inputValue()).toBe('200')
      await type('Цена', '200')
      await colleague(page, { price: 300 })
      await page.waitForTimeout(100)
      expect(await price.inputValue()).toBe('200')
      await price.press('Tab')
      await page.waitForTimeout(100)
      expect(await price.inputValue()).toBe('300')
      expect(await lines().count()).toBe(0)
    })

    test('saved by Enter, without leaving the field: the dispute is not passed over', async () => {
      await open()
      const price = await type('Цена', '25')
      await colleague(page, { price: 300 })
      await page.waitForTimeout(100)
      await price.press('Enter')
      await page.getByRole('button', { name: 'Сохранить' }).dispatchEvent('click')
      await page.getByText('показан под полем').waitFor()
      expect(await lines().allInnerTexts()).toEqual(LINE)
      expect(await price.inputValue()).toBe('25')
    })

    test('the answer to a save brings a change of others while the next number is being typed', async () => {
      await open()
      await page.getByLabel('Заметка').fill('моё')
      await call(page, 'wait')
      await page.getByRole('button', { name: 'Сохранить' }).click()
      const price = await type('Цена', '25')
      await call(page, 'answer', { price: 300 })
      await page.getByText('Сохранено').waitFor()
      expect(await price.inputValue()).toBe('25')
      await price.press('Tab')
      await lines().first().waitFor()
      expect(await lines().allInnerTexts()).toEqual(LINE)
      expect(await price.inputValue()).toBe('25')
    })
  })
})
