import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, Locator, Page } from 'playwright-core'

import { type DatePreset, presetDays } from '../../src/tables/date-presets.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* Filter panel in a production build of a Nuxt UI project: focus, layout and window animations exist only in a real engine. */
setDefaultTimeout(60_000)

/* Not the zone of the server and tests: the period's days must be computed in the browser's zone. */
const ZONE = 'Asia/Tokyo'

/* All the page's filters are set by the URL. */
const EVERY =
  '/?status=1&manager=1&tag=a&createdFrom=2026-03-10&createdTo=2026-03-12&closedPreset=today&sumMin=1&qty=2&paid=true&note=x'

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/bar'),
    project: ['@iconify-json', '@internationalized', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  server = spawnServer(dir, {})
  origin = await listeningUrl(server)
}, 240_000)

afterAll(async () => {
  server.kill()
  await server.exited
  await removeFixture(dir)
})

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  let context: BrowserContext | undefined
  let page: Page
  /* Console errors and warnings, and icons that were fetched from the network. */
  let noise: string[]
  /* Requests to the select's endpoint. */
  let asked: URL[]

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await context?.close()
    context = undefined
    expect(noise).toEqual([])
  })

  async function open(path = '/', { width = 1280, height = 800, hasTouch = false } = {}): Promise<void> {
    noise = []
    asked = []
    context = await browser.newContext({ viewport: { width, height }, timezoneId: ZONE, locale: 'ru-RU', hasTouch })
    /* Window errors that the browser does not write to the console: «ResizeObserver loop». */
    await context.addInitScript(() =>
      addEventListener('error', (event) => console.error((event as ErrorEvent).message)),
    )
    page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') noise.push(message.text())
    })
    page.on('pageerror', (error) => noise.push(error.message))
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname === '/api/people') asked.push(url)
      /* An icon that was not shipped with the build. */
      if (url.pathname.startsWith('/api/_nuxt_icon') || url.host.includes('iconify')) {
        noise.push(`значок из сети: ${url.href}`)
      }
    })
    await page.goto(`${origin}${path}`)
    await page.getByTestId(path.startsWith('/sort') ? 'sort' : 'query').waitFor()
  }

  const addButton = () => page.getByRole('button', { name: 'Добавить фильтр' })
  const resetButton = () => page.getByRole('button', { name: 'Сбросить все фильтры' })
  const option = (key: string) => page.getByTestId(`mega-filter-option-${key}`)
  const value = (key: string, id: string | number) => page.getByTestId(`mega-filter-value-${key}-${id}`)
  const chips = () => page.locator('.mega-filter-token')
  const chip = (label: string) => chips().filter({ hasText: label })
  const main = (label: string) => chip(label).locator('button').first()
  const dialog = () => page.getByRole('dialog')
  const finder = () => dialog().getByPlaceholder('Найти фильтр...')
  const search = () => dialog().getByPlaceholder('Поиск...')
  const options = () => page.getByRole('option')
  const names = async () => (await options().allInnerTexts()).map((text) => text.trim())
  const query = async (): Promise<unknown> => JSON.parse(await page.getByTestId('query').innerText())
  const isFocused = (locator: Locator) => locator.evaluate((element) => element === document.activeElement)
  const strip = () => chips().first().locator('xpath=../..')
  const scrolled = () => strip().evaluate((element) => element.scrollLeft)

  /** Wait for the value; if it never comes, the comparison shows what is there. */
  async function until(read: () => Promise<unknown>, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (Bun.deepEquals(await read(), expected, true)) return
      await page.waitForTimeout(50)
    }
    expect(await read()).toEqual(expected)
  }
  const closed = () => until(() => dialog().count(), 0)
  /* Reka hears a press beside the window by a timer after it has given the focus; one of the page's own, set later, ends after it. */
  const hearsOutside = () => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))
  const focused = (locator: Locator) => until(() => isFocused(locator), true)

  async function add(key: string): Promise<void> {
    await addButton().click()
    await option(key).click()
    await dialog().waitFor()
    await option(key).waitFor({ state: 'detached' })
  }

  async function escape(): Promise<void> {
    await page.keyboard.press('Escape')
    await closed()
  }

  /* The window takes a second to leave: anything that uses a timer to wait for it to finish will fire too early. */
  const slowExit = () =>
    page.addStyleTag({ content: '[role="dialog"][data-state="closed"] { animation-duration: 1s !important; }' })

  test('селект формы: набрали и сразу Enter → строка прежнего списка не выбрана, а ответ выбирается тем же Enter', async () => {
    await open('/select')
    const { promise: isAnswered, resolve: answer } = Promise.withResolvers<undefined>()
    await page.route(
      (url) => url.searchParams.has('search'),
      async (route) => {
        await isAnswered
        await route.continue()
      },
    )
    await page.getByLabel('Ответственный').click()
    await options().first().waitFor()
    await page.keyboard.type('Мария')
    await page.keyboard.press('Enter')
    await until(async () => asked.at(-1)?.searchParams.get('search'), 'Мария')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    expect([await query(), await options().count()]).toEqual([0, 7])

    answer(undefined)
    await until(names, ['Мария Лис'])
    await page.keyboard.press('Enter')
    await until(query, 3)
    await until(() => options().count(), 0)
  })

  test('селект формы: набрали, ответ едет, а нужная строка уже на экране → щелчок её выбирает', async () => {
    await open('/select')
    await page.route(
      (url) => url.searchParams.has('search'),
      () => new Promise<void>(() => {}),
    )
    await page.getByLabel('Ответственный').click()
    await options().first().waitFor()
    await page.keyboard.type('Юрий')
    await until(async () => asked.at(-1)?.searchParams.get('search'), 'Юрий')
    await options().filter({ hasText: 'Юрий Зайцев' }).click()
    await until(query, 7)
    await until(() => options().count(), 0)
  })

  test("on a finger's screen the lists open without the keyboard over them, a field alone in its window takes it", async () => {
    await open('/', { hasTouch: true })
    /* WebKit here has no coarse pointer. */
    await page.evaluate(() => {
      const real = matchMedia
      globalThis.matchMedia = (media) =>
        real.call(
          globalThis,
          media.replaceAll(/\((?:any-)?pointer: coarse\)/gu, 'all').replaceAll('(any-pointer: fine)', 'not all'),
        )
    })
    const inWindow = () => dialog().evaluate((element) => element === document.activeElement)
    await addButton().click()
    await finder().waitFor()
    await page.waitForTimeout(200)
    expect(await isFocused(finder())).toBe(false)
    expect(await inWindow()).toBe(true)
    await option('status').click()
    await search().waitFor()
    await option('status').waitFor({ state: 'detached' })
    await page.waitForTimeout(200)
    expect(await isFocused(search())).toBe(false)
    expect(await inWindow()).toBe(true)
    await escape()

    await add('qty')
    await focused(dialog().getByLabel('Количество', { exact: true }))
  })

  describe('добавление', () => {
    test('редактор открывается и остаётся открытым, как бы долго список ни уезжал', async () => {
      await open()
      await slowExit()
      await addButton().click()
      await finder().waitFor()
      const focuses = await addButton().evaluateHandle((button) => {
        const seen: string[] = []
        button.addEventListener('focus', () => seen.push('фокус вернулся на кнопку'))
        return seen
      })
      await option('status').click()
      await search().waitFor()
      await page.waitForTimeout(600)
      expect(await dialog().count()).toBe(1)
      await focused(search())
      expect(await focuses.jsonValue()).toEqual([])
    })

    test('редактор периода приезжает позже окна, а фокус всё равно в нём', async () => {
      await open()
      await add('created')
      await focused(dialog().getByRole('button', { name: 'Сегодня', exact: true }))
    })

    test('Esc и щелчок мимо возвращают фокус на кнопку, щелчок в другое поле — нет', async () => {
      await open()
      await addButton().click()
      await focused(finder())
      await escape()
      await focused(addButton())

      await addButton().click()
      await focused(finder())
      await hearsOutside()
      await page.mouse.click(900, 600)
      await closed()
      await focused(addButton())
      /* Returning focus is no reason to show a tooltip. */
      await page.waitForTimeout(800)
      expect(await page.getByRole('tooltip').count()).toBe(0)

      await addButton().click()
      await focused(finder())
      await hearsOutside()
      await page.getByLabel('Найти в списке').click()
      await closed()
      await page.waitForTimeout(200)
      await focused(page.getByLabel('Найти в списке'))
    })

    test('открыли заново, пока список уезжал, — прежний выбор не доезжает', async () => {
      await open()
      await slowExit()
      await addButton().click()
      await finder().fill('стат')
      await option('status').click()
      await addButton().click()
      await focused(finder())
      expect(await finder().inputValue()).toBe('')
      await escape()
      await focused(addButton())
      await page.waitForTimeout(300)
      expect(await chips().count()).toBe(0)
      expect(await dialog().count()).toBe(0)
    })

    test('список: разделы, вид фильтра, поиск по названию и ключу, пустой при каждом открытии', async () => {
      await open()
      await addButton().hover()
      await page.getByRole('tooltip', { name: 'Добавить фильтр' }).waitFor()
      await addButton().click()
      await finder().waitFor()
      expect(await names()).toEqual([
        'Статус\nсписок',
        'Менеджер\nсписок',
        'Метка\nсписок',
        'Дата создания\nпериод',
        'Дата закрытия\nпериод',
        'Сумма\nдиапазон',
        'Количество\nчисло',
        'Оплачено\nда или нет',
        'Комментарий\nтекст',
      ])
      for (const category of ['Заявка', 'Даты', 'Деньги']) {
        expect(await dialog().getByText(category, { exact: true }).count()).toBe(1)
      }
      /* The Nuxt UI themes arrived: without them the items have no padding and the switch has no size. */
      expect(
        await options()
          .first()
          .evaluate((element) => getComputedStyle(element).paddingLeft),
      ).not.toBe('0px')
      expect((await dialog().getByRole('switch').boundingBox())!.width).toBeGreaterThan(20)

      await finder().fill('сумм')
      await until(names, ['Сумма\nдиапазон'])
      await finder().fill('closed')
      await until(names, ['Дата закрытия\nпериод'])
      await finder().fill('нет такого')
      await dialog().getByText('Ничего не найдено').waitFor()
      await escape()
      await addButton().click()
      await until(() => options().count(), 9)
      expect(await finder().inputValue()).toBe('')
    })

    test('the list of filters shrinks from under a resting mouse → Enter still adds the found one', async () => {
      await open()
      await addButton().click()
      await options().nth(4).hover()
      await page.keyboard.type('опл')
      await until(names, ['Оплачено\nда или нет'])
      await page.waitForTimeout(300)
      await page.keyboard.press('Enter')
      await until(() => dialog().getByRole('option', { name: 'Любое' }).count(), 1)
    })

    test('когда добавлять нечего, так и сказано', async () => {
      await open(EVERY)
      await addButton().click()
      await dialog().getByText('Все фильтры активны').waitFor()
    })

    test('только клавиатурой: добавить, найти, выбрать, закрыть и снять', async () => {
      await open()
      await addButton().focus()
      await page.keyboard.press('Enter')
      await focused(finder())
      /* The second row of the list. */
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await focused(search())
      await page.keyboard.type('лис')
      await until(names, ['Мария Лис'])
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await until(query, { manager: '3' })
      await escape()
      await focused(main('Менеджер'))
      expect(await main('Менеджер').evaluate((element) => element.matches(':focus-visible'))).toBe(true)

      await page.keyboard.press('Enter')
      await focused(search())
      await escape()
      await focused(main('Менеджер'))
      await page.keyboard.press('Tab')
      await focused(page.getByRole('button', { name: 'Удалить фильтр Менеджер' }))
      await page.keyboard.press('Enter')
      await until(() => chips().count(), 0)
      await focused(addButton())

      await page.keyboard.press('Enter')
      await focused(finder())
      await page.keyboard.type('опл')
      await until(names, ['Оплачено\nда или нет'])
      await page.keyboard.press('Enter')
      await until(() => dialog().getByRole('option', { name: 'Любое' }).count(), 1)
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
      await until(query, { paid: 'false' })
      await closed()
      await focused(main('Оплачено'))
    })
  })

  describe('список с сервера', () => {
    test('набрали и сразу Enter -> из прежнего списка ничего не выбрано, а с ответом Enter берёт его строку', async () => {
      await open('/')
      await addButton().click()
      await option('manager').click()
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      /* In a single call inside the page: otherwise the response could arrive before Enter. */
      await search().evaluate(async (input: HTMLInputElement) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'мар')
        input.dispatchEvent(new InputEvent('input', { bubbles: true }))
        await new Promise((resolve) => {
          requestAnimationFrame(resolve)
        })
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })
      await until(names, ['Мария Лис'])
      expect(await query()).toEqual({})
      await page.keyboard.press('Enter')
      await until(query, { manager: '3' })
    })

    test('the answer is shorter than «Загрузка…» and slips from under a resting mouse → Enter still takes the found row', async () => {
      await open('/')
      await addButton().click()
      await option('manager').click()
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      const { promise: isAnswered, resolve: answer } = Promise.withResolvers<undefined>()
      await page.route(
        (url) => url.searchParams.has('search'),
        async (route) => {
          await isAnswered
          await route.continue()
        },
      )
      await page.keyboard.type('мар')
      await dialog().getByText('Загрузка…').waitFor()
      const list = (await dialog().locator('[data-slot="root"]').first().boundingBox())!
      await page.mouse.move(list.x + 40, list.y + list.height - 4)
      answer(undefined)
      await until(names, ['Мария Лис'])
      /* The browser tells about the pointer a frame or two later than the list changes. */
      await page.waitForTimeout(300)
      await page.keyboard.press('Enter')
      await until(query, { manager: '3' })
    })

    test('поиск идёт на ручку, а повторное открытие сразу показывает прежний список и перечитывает его', async () => {
      await open('/?manager=1')
      await main('Менеджер').click()
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      const found = Promise.withResolvers<void>()
      await page.route('**/api/people?*search=*', async (route) => {
        await found.promise
        await route.continue()
      })
      await search().fill('ол')
      /* While the response is in flight, the previous list is not passed off as it. */
      await until(names, [])
      found.resolve()
      /* A selected item missing from the response comes first. */
      await until(names, ['Анна Ковалёва', 'Олег Сидоров', 'Пётр Волков'])
      expect(asked.at(-1)?.searchParams.get('search')).toBe('ол')
      await escape()
      await page.unrouteAll()

      const answer = Promise.withResolvers<void>()
      await page.route('**/api/people**', async (route) => {
        await answer.promise
        await route.continue()
      })
      const before = asked.length
      await main('Менеджер').click()
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      expect(await search().inputValue()).toBe('')
      await until(async () => asked.length, before + 1)
      answer.resolve()
    })

    test('список обрывается не молча: сказано, сколько показано и что остальное найдёт поиск', async () => {
      await open()
      await add('manager')
      const more = dialog().getByText('Показаны первые 3, остальное найдёт поиск')
      await more.waitFor()
      await search().fill('лис')
      await until(names, ['Мария Лис'])
      expect(await more.count()).toBe(0)
    })

    test('длинные названия, разные только в конце, видны целиком', async () => {
      const long = (tail: string) => `Республиканское предприятие почтовой связи (${tail})`
      await open()
      await page.route('**/api/people**', (route) =>
        route.fulfill({ json: ['первый', 'второй'].map((tail, index) => ({ value: index, label: long(tail) })) }),
      )
      await add('manager')
      await until(names, [long('первый'), long('второй')])
      const clipped = await options().evaluateAll(
        (rows) =>
          rows
            .flatMap((row) => [...row.querySelectorAll('*')])
            .filter((part) => part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0).length,
      )
      expect(clipped).toBe(0)
    })

    test('сбой назван словами, а повтор ищет то же', async () => {
      await open()
      await add('manager')
      await value('manager', 1).waitFor()
      let isDown = true
      await page.route('**/api/people**', (route) =>
        isDown ? route.fulfill({ status: 500, json: { message: 'база перегружена' } }) : route.continue(),
      )
      await search().fill('лис')
      await dialog().getByText('Не удалось загрузить список').waitFor()
      expect(await options().count(), 'прежний список за ответ на этот поиск не выдаётся').toBe(0)
      isDown = false
      await dialog().getByRole('button', { name: 'Повторить' }).click()
      await until(names, ['Мария Лис'])
      expect(await search().inputValue()).toBe('лис')
      expect(await dialog().getByText('Не удалось загрузить список').count()).toBe(0)
      await focused(search())
      /* The browser itself logs a 500 response to the console. */
      noise = noise.filter((line) => !line.includes('500'))
    })

    test('сервер ещё не ответил -> «Загрузка…», а не пустое окно', async () => {
      await open()
      await page.route('**/api/people**', () => new Promise<void>(() => {}))
      await add('manager')
      await dialog().getByText('Загрузка…').waitFor()
      expect(await dialog().getByText('Ничего не найдено').count()).toBe(0)
    })

    test('имя выбранного не прочиталось -> окно не врёт «Нет в списке», «Повторить» подписывает и чип', async () => {
      await open()
      let isDown = true
      await page.route('**/api/people**', (route) =>
        isDown ? route.fulfill({ status: 500, json: { message: 'база перегружена' } }) : route.continue(),
      )
      await page.goto(`${origin}/?manager=1`)
      await until(async () => (await main('Менеджер').innerText()).includes('Выбрано: 1'), true)
      await main('Менеджер').click()
      await dialog().getByText('Не удалось загрузить список').waitFor()
      expect(await names()).toEqual(['Не загружено'])
      isDown = false
      await dialog().getByRole('button', { name: 'Повторить' }).click()
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      expect(await main('Менеджер').innerText()).toContain('Анна Ковалёва')
      noise = noise.filter((line) => !line.includes('500'))
    })

    test('второй щелчок по «Повторить» не выбирает вариант, который встал на место кнопки', async () => {
      await open()
      let isDown = true
      await page.route('**/api/people**', (route) =>
        isDown ? route.fulfill({ status: 500, json: { message: 'база перегружена' } }) : route.continue(),
      )
      await add('manager')
      const retry = dialog().getByRole('button', { name: 'Повторить' })
      await retry.waitFor()
      const { x, y, width, height } = (await retry.boundingBox())!
      isDown = false
      for (let click = 0; click < 2; click += 1) {
        await page.mouse.click(x + width / 2, y + height / 2)
        await page.waitForTimeout(250)
      }
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      expect(await query()).toEqual({})
      noise = noise.filter((line) => !line.includes('500'))
    })

    test('выбранное вне выдачи стоит первым и снимается; имя выбранного второй раз не спрашивают', async () => {
      await open('/?manager=7')
      await until(async () => (await main('Менеджер').innerText()).includes('Юрий Зайцев'), true)
      await main('Менеджер').click()
      await until(names, ['Юрий Зайцев', 'Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])
      expect(await options().first().getAttribute('aria-selected')).toBe('true')
      await value('manager', 7).click()
      await until(query, {})
      await until(names, ['Анна Ковалёва', 'Игорь Петров', 'Мария Лис'])

      const byIds = () => asked.filter((url) => url.searchParams.has('selectedIds')).length
      const before = byIds()
      await value('manager', 2).click()
      await until(query, { manager: '2' })
      await until(async () => (await main('Менеджер').innerText()).includes('Игорь Петров'), true)
      await page.waitForTimeout(200)
      expect(byIds()).toBe(before)

      await dialog().getByRole('button', { name: 'Очистить выбор (1)' }).click()
      await until(query, {})
      await focused(search())
    })
  })

  describe('значения', () => {
    const isSelected = (name: string) => page.getByRole('option', { name }).getAttribute('aria-selected')

    test('из адреса приходят строки, а у вариантов числа: отмечены, снимаются и не двоятся', async () => {
      await open('/?status=2,4')
      await until(async () => (await main('Статус').innerText()).includes('В работе +1'), true)
      await main('Статус').click()
      await search().waitFor()
      expect([await isSelected('В работе'), await isSelected('Согласование'), await isSelected('Новая')]).toEqual([
        'true',
        'true',
        'false',
      ])
      await value('status', 2).click()
      await until(query, { status: '4' })
      await value('status', 1).click()
      await until(query, { status: '4,1' })
      await value('status', 1).click()
      await until(query, { status: '4' })
      await value('status', 4).click()
      await until(query, {})
      expect(
        await dialog()
          .getByRole('button', { name: /^Очистить выбор/ })
          .count(),
      ).toBe(0)
    })

    test('выбранное, которого нет среди готовых, снимается; пока вариантов нет вовсе, «нет в списке» не пишется', async () => {
      await open('/?tag=zzz')
      await main('Метка').click()
      await until(names, ['Нет в списке', 'первая метка'])
      await escape()
      await page.getByRole('button', { name: 'Убрать метки' }).click()
      await main('Метка').click()
      await dialog().getByRole('button', { name: 'Очистить выбор (1)' }).waitFor()
      expect(await names()).toEqual([])
      await escape()
    })

    test('поиск по готовым вариантам, а приехавшие позже видны', async () => {
      await open('/?tag=a')
      await main('Метка').click()
      await until(names, ['первая метка'])
      await escape()
      await page.getByRole('button', { name: 'Добавить метку' }).click()
      await main('Метка').click()
      await until(names, ['первая метка', 'вторая метка'])
      await search().fill('втор')
      await until(names, ['вторая метка'])
    })

    test('да, нет и любое', async () => {
      await open('/?paid=true')
      await main('Оплачено').click()
      await dialog().getByRole('option', { name: 'Да' }).waitFor()
      expect(await isSelected('Да')).toBe('true')
      await value('paid', 'false').click()
      await until(query, { paid: 'false' })
      await closed()
      await main('Оплачено').click()
      await dialog().getByRole('option', { name: 'Любое' }).click()
      await until(query, {})
    })

    test('поле приехало поздно: курсор всё равно в нём, а окно, закрытое раньше, ничего не ломает', async () => {
      await open()
      const late = Promise.withResolvers<void>()
      let files = 0
      await page.route('**/_nuxt/*.js', async (route) => {
        files += 1
        await late.promise
        await route.continue()
      })
      await add('sum')
      await until(() => Promise.resolve(files > 0), true)
      expect(await dialog().getByRole('spinbutton').count()).toBe(0)
      await escape()
      await main('Сумма').click()
      /* Until the file arrives, the window is empty and has no size: invisible to Playwright. */
      await dialog().waitFor({ state: 'attached' })
      late.resolve()
      await focused(dialog().getByLabel('От', { exact: true }))
      await page.keyboard.type('100')
      await page.keyboard.press('Enter')
      await until(query, { sumMin: '100' })
    })

    test('дробное не округляется: Enter и кнопка применяют набранное', async () => {
      await open('/?sumMin=1')
      await main('Сумма').click()
      await focused(dialog().getByLabel('От', { exact: true }))
      await page.keyboard.press('Control+a')
      await page.keyboard.type('12.5')
      await page.keyboard.press('Tab')
      await page.keyboard.type('99,95')
      await page.keyboard.press('Enter')
      await until(query, { sumMin: '12.5', sumMax: '99.95' })
    })

    test('диапазон и число: Enter и кнопка применяют, «Очистить» снимает', async () => {
      await open()
      await add('sum')
      const from = dialog().getByLabel('От', { exact: true })
      const to = dialog().getByLabel('До', { exact: true })
      await focused(from)
      await page.keyboard.type('100')
      await to.click()
      await page.keyboard.type('250')
      await page.keyboard.press('Enter')
      await until(query, { sumMin: '100', sumMax: '250' })
      await closed()
      await main('Сумма').click()
      expect([await from.inputValue(), await to.inputValue()]).toEqual(['100', '250'])
      await dialog().getByRole('button', { name: 'Очистить' }).click()
      await until(query, {})
      expect(await dialog().count()).toBe(1)
      await focused(from)
      await escape()

      await add('qty')
      await focused(dialog().getByLabel('Количество', { exact: true }))
      await page.keyboard.type('5')
      await dialog().getByRole('button', { name: 'Применить' }).click()
      await until(query, { qty: '5' })
      await closed()
    })

    test('текст уходит сам после паузы, по Enter — сразу, и закрытое окно набранного не теряет', async () => {
      await open()
      await add('note')
      const field = dialog().getByLabel('Комментарий', { exact: true })
      await focused(field)
      await page.keyboard.type('ка')
      expect(await query()).toEqual({})
      await until(query, { note: 'ка' })
      await page.keyboard.type('т')
      await page.keyboard.press('Enter')
      expect(await query()).toEqual({ note: 'кат' })
      await closed()

      await main('Комментарий').click()
      await focused(field)
      await page.keyboard.press('End')
      await page.keyboard.type('я')
      await page.keyboard.press('Escape')
      await until(query, { note: 'катя' })
      await closed()

      await main('Комментарий').click()
      await focused(field)
      await page.keyboard.type('!')
      await page.getByRole('button', { name: 'Удалить фильтр Комментарий' }).click()
      await closed()
      await page.waitForTimeout(600)
      expect(await query()).toEqual({})
      expect(await chips().count()).toBe(0)
    })
  })

  describe('периоды', () => {
    const preset = (name: string) => dialog().getByRole('button', { name, exact: true })
    const pressed = () =>
      dialog().getByRole('group', { name: 'Готовые периоды' }).locator('[aria-pressed="true"]').allInnerTexts()
    const day = (date: string) => dialog().locator(`[data-value="${date}"]:not([data-outside-view])`)
    const days = (name: DatePreset) => presetDays(name, ZONE)

    test('по умолчанию в запрос едет токен, окно закрывается, а период отмечен', async () => {
      await open()
      await add('created')
      await preset('Вчера').click()
      await until(query, { createdPreset: 'yesterday' })
      await closed()
      await main('Дата создания').click()
      await until(pressed, ['Вчера'])
    })

    test('`presetAs="days"`: едут первый и последний день в зоне браузера', async () => {
      await open('/?presets=days')
      await add('created')
      await preset('Прошлый месяц').click()
      const { from, to } = days('prevMonth')
      await until(query, { createdFrom: from, createdTo: to })
      await closed()
      await main('Дата создания').click()
      await until(pressed, ['Прошлый месяц'])
    })

    test('календарь закрывает окно только с обоими краями', async () => {
      await open('/?createdFrom=2026-03-10&createdTo=2026-03-12')
      await main('Дата создания').click()
      await day('2026-03-16').click()
      await page.waitForTimeout(400)
      expect(await dialog().count()).toBe(1)
      expect(await query()).toEqual({ createdFrom: '2026-03-10', createdTo: '2026-03-12' })
      await day('2026-04-02').click()
      await until(query, { createdFrom: '2026-03-16', createdTo: '2026-04-02' })
      await closed()

      /* With the keyboard. */
      await main('Дата создания').click()
      await day('2026-03-16').focus()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Enter')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await until(query, { createdFrom: '2026-03-17', createdTo: '2026-03-24' })
    })
  })

  test('a value cut in its chip is whole in a tooltip; one that fits has none', async () => {
    const long = 'позвонить за час, въезд со двора, пропуск на охране'
    const tooltip = () => page.getByRole('tooltip')
    await open(`/?note=${encodeURIComponent(long)}`)
    await main('Комментарий').hover()
    await until(() => tooltip().allInnerTexts(), [long])
    /* Over an open editor it would only be in the way. */
    await main('Комментарий').click()
    await dialog().waitFor()
    await until(() => tooltip().count(), 0)

    await page.goto(`${origin}/?note=x`)
    await main('Комментарий').hover()
    await page.waitForTimeout(1_000)
    expect(await tooltip().count()).toBe(0)
  })

  describe('строка чипов', () => {
    const left = () => page.getByRole('button', { name: 'Прокрутить фильтры влево' })
    const right = () => page.getByRole('button', { name: 'Прокрутить фильтры вправо' })
    const arrows = async () => [await left().isVisible(), await right().isVisible()]
    const fades = () =>
      strip().evaluate((element) => ['fade-start', 'fade-end'].filter((name) => element.classList.contains(name)))

    test('стрелки и затухание — только в ту сторону, куда есть что листать', async () => {
      await open(EVERY, { width: 1900 })
      await until(() => chips().count(), 9)
      expect(await arrows()).toEqual([false, false])
      expect(await fades()).toEqual([])

      await page.setViewportSize({ width: 700, height: 800 })
      await until(arrows, [false, true])
      await until(fades, ['fade-end'])
      await right().click()
      await until(arrows, [true, true])
      await until(fades, ['fade-start', 'fade-end'])
      await strip().evaluate((element) => element.scrollTo({ left: element.scrollWidth }))
      await until(arrows, [true, false])
      await until(fades, ['fade-start'])

      /* The chip label grew, but the bar width and scroll did not: there is something to scroll to on the right again. */
      await page.getByRole('button', { name: 'Переименовать метки' }).click()
      await until(arrows, [true, true])

      /* Removed so many that the rest fits: no arrows. */
      for (const label of [
        'Комментарий',
        'Оплачено',
        'Количество',
        'Сумма',
        'Дата закрытия',
        'Дата создания',
        'Метка',
      ]) {
        await page.getByRole('button', { name: `Удалить фильтр ${label}` }).click()
      }
      await until(() => left().count(), 0)
      expect(await right().count()).toBe(0)
      expect(await fades()).toEqual([])
    })

    test('новый чип за краем строки подъезжает в вид', async () => {
      await open('/?status=1&manager=1&tag=a&createdFrom=2026-03-10&createdTo=2026-03-12&sumMin=1&paid=true', {
        width: 700,
      })
      await until(() => right().isVisible(), true)
      await add('note')
      await until(async () => {
        const [box, view] = [await chip('Комментарий').boundingBox(), await strip().boundingBox()]
        return box !== null && view !== null && box.x >= view.x && box.x + box.width <= view.x + view.width + 1
      }, true)
    })

    test('телефон 390 px: страница не ездит вбок, чипы листаются, окна не шире экрана', async () => {
      await open(EVERY, { width: 390, height: 844, hasTouch: true })
      await until(fades, ['fade-end'])
      /* A finger swipes, and the row needs the room of the arrows: beside a search it is as wide as one chip. */
      expect(await arrows()).toEqual([false, false])
      expect((await strip().boundingBox())!.width).toBeGreaterThan(130)
      const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth)
      const isOnScreen = async (locator: Locator) => {
        const box = (await locator.boundingBox())!
        return box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844
      }
      expect(await pageWidth()).toBe(390)

      expect(await scrolled()).toBe(0)
      const view = (await strip().boundingBox())!
      const [x, y] = [view.x + view.width / 2, view.y + view.height / 2]
      if (engine === 'chromium') {
        /* Finger: touch, swipe left, release. */
        const devtools = await context!.newCDPSession(page)
        const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
          devtools.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: at === undefined ? [] : [{ x: at, y }],
          })
        await touch('touchStart', x + 50)
        for (let step = 1; step <= 10; step += 1) await touch('touchMove', x + 50 - step * 10)
        await touch('touchEnd')
      } else {
        /* Playwright has no finger gesture for WebKit: the same scroll with a touchpad. */
        await page.mouse.move(x, y)
        await page.mouse.wheel(120, 0)
      }
      await until(async () => (await scrolled()) > 50, true)
      expect(await pageWidth()).toBe(390)

      await addButton().click()
      await finder().waitFor()
      await until(() => isOnScreen(dialog()), true)
      await escape()
      await main('Статус').click()
      await search().waitFor()
      await until(() => isOnScreen(dialog()), true)
      await escape()
      await main('Дата создания').click()
      const months = dialog().locator('[data-slot="grid"]')
      await months.first().waitFor()
      expect(await months.count()).toBe(1)
      await until(() => isOnScreen(dialog()), true)
      expect(await pageWidth()).toBe(390)
    })
  })

  describe('the tools and the chips under a finger', () => {
    const boxOf = async (locator: Locator) => (await locator.boundingBox())!
    const remove = (label: string) => chip(label).locator('button').last()

    test('«add» and «reset» stand in a row, 40 px each; the cross is there only with something to reset', async () => {
      await open('/?status=1&paid=true', { width: 390, height: 844, hasTouch: true })
      const [plus, cross] = [await boxOf(addButton()), await boxOf(resetButton())]
      for (const { width, height } of [plus, cross, await boxOf(remove('Статус'))])
        expect([width, height]).toEqual([40, 40])
      expect((await boxOf(main('Статус'))).height).toBe(40)
      expect(cross.y).toBe(plus.y)
      expect(cross.x).toBeGreaterThanOrEqual(plus.x + plus.width)
      await resetButton().tap()
      await until(query, {})
      expect(await resetButton().isVisible()).toBe(false)
      await focused(addButton())
    })

    test('with a mouse they stay two halves of a square, the cross always there', async () => {
      await open('/?status=1')
      const [plus, cross] = [await boxOf(addButton()), await boxOf(resetButton())]
      expect(cross.x).toBe(plus.x)
      expect(cross.y).toBeGreaterThanOrEqual(plus.y + plus.height)
      expect((await boxOf(remove('Статус'))).width).toBe(24)
      await resetButton().click()
      await until(() => chips().count(), 0)
      expect(await resetButton().isVisible()).toBe(true)
    })
  })

  describe('память и сброс', () => {
    test('«Запоминать фильтры» переживает перезагрузку вместе со значениями', async () => {
      await open()
      await add('status')
      await value('status', 5).click()
      await escape()
      await addButton().click()
      const remember = dialog().getByRole('switch', { name: 'Запоминать фильтры' })
      await dialog().getByText('Запоминать фильтры').hover()
      await page.getByRole('tooltip', { name: /сохраняются в браузере/ }).waitFor()
      expect(await remember.getAttribute('aria-checked')).toBe('false')
      await remember.click()
      await until(() => remember.getAttribute('aria-checked'), 'true')
      await page.reload()
      await page.getByTestId('query').waitFor()
      await until(query, { status: '5' })
      await addButton().click()
      expect(await remember.getAttribute('aria-checked')).toBe('true')
    })

    test('без кнопки добавления: выбранное в своём окне меняют и снимают на чипах', async () => {
      await open('/?window=1&status=1&qty=2')
      expect(await addButton().count()).toBe(0)
      await main('Статус').click()
      await value('status', 2).click()
      await until(query, { status: '1,2', qty: '2' })
      await escape()
      await page.getByRole('button', { name: 'Удалить фильтр Количество' }).click()
      await until(query, { status: '1,2' })
      await focused(main('Статус'))
      await resetButton().click()
      await until(query, {})
    })

    test.each(['Удалить фильтр Статус', 'Сбросить все фильтры'])(
      'панель, которую проект прячет без чипов, исчезает без ошибки: %s',
      async (name) => {
        await open('/?window=1&vanish=1&status=1')
        await page.getByRole('button', { name }).click()
        await until(query, {})
        await until(() => resetButton().count(), 0)
      },
    )

    test('сброс без чипов неактивен, а с ними снимает всё и отдаёт фокус кнопке добавления', async () => {
      await open()
      expect(await resetButton().isDisabled()).toBe(true)
      await open('/?status=1&paid=true')
      await resetButton().click()
      await until(query, {})
      expect(await chips().count()).toBe(0)
      expect(await resetButton().isDisabled()).toBe(true)
      await focused(addButton())
    })
  })

  describe('заголовок с сортировкой', () => {
    const sort = () => page.getByTestId('sort').innerText()
    const header = (name: string) => page.getByRole('button', { name, exact: true })

    test('по возрастанию → по убыванию → порядок списка; имя говорит порядок', async () => {
      await open('/sort')
      await header('Создано, по убыванию').waitFor()
      const color = (name: string) => header(name).evaluate((element) => getComputedStyle(element).color)
      expect(await color('Создано, по убыванию')).not.toBe(await color('Название'))

      await header('Название').click()
      await until(sort, 'title asc')
      await header('Название, по возрастанию').click()
      await until(sort, 'title desc')
      await header('Название, по убыванию').click()
      await until(sort, 'createdAt desc')

      /* A column with an icon instead of a word is called by its own name. */
      await header('Менеджер').click()
      await until(sort, 'owner asc')
      const icons = header('Менеджер, по возрастанию').locator('svg, .iconify')
      expect(await icons.count()).toBe(2)
      for (const icon of await icons.all()) {
        expect(await icon.boundingBox()).toMatchObject({ width: 16, height: 16 })
      }
    })

    test('выглядит заголовком: шрифт ячейки, значки в размер и отступ проекта прижимает вправо', async () => {
      await open('/sort')
      const measured = await header('Создано, по убыванию').evaluate((button) => {
        const cell = button.closest('th')!
        const icon = button.querySelector('svg')!.getBoundingClientRect()
        const box = button.getBoundingClientRect()
        const own = getComputedStyle(button)
        const of = getComputedStyle(cell)
        return {
          isSameFont: own.fontSize === of.fontSize && own.fontWeight === of.fontWeight,
          icon: [icon.width, icon.height],
          gapRight: Math.round(cell.getBoundingClientRect().right - box.right - Number.parseFloat(of.paddingRight)),
        }
      })
      expect(measured).toEqual({ isSameFont: true, icon: [16, 16], gapRight: 0 })
    })
  })
})
