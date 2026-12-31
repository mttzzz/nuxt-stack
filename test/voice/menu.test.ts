import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type axeCore from 'axe-core'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'
import type { App } from 'vue'

import { OWN_VISIT } from '../../src/people/visit.ts'
import { measureFirstScreen } from '../../src/test/e2e/first-screen.ts'
import type { SendBody, VoiceMessage, VoiceSummary } from '../../src/voice/types.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { messageOf, NEWS, summaryOf } from './menu.samples.ts'
import {
  type Api,
  apiOf,
  type Fault,
  type MenuFixture,
  keyboard,
  NOW,
  serveApi,
  startMenuFixture,
} from './menu.stand.ts'

/* The two lines of voice, the card and the panel in a production build of a portal, the API answered from typed samples. */
setDefaultTimeout(120_000)

let fixture: MenuFixture

beforeAll(async () => {
  fixture = await startMenuFixture()
}, 600_000)
afterAll(() => fixture.stop())

const axe = await Bun.file(Bun.resolveSync('axe-core/axe.min.js', import.meta.dir)).text()

const MESSAGE = '/api/voice/messages'
const READ = '/api/voice/messages/read'
const SEEN = '/api/voice/seen'

const quiet = (): Api => apiOf({ summary: summaryOf({ unread: 0 }) })

const HOUR_MS = 3_600_000
const ago = (hours: number): string => new Date(NOW - hours * HOUR_MS).toISOString()

/* Long enough that only a few fit in the panel; a day each, the later the higher its number. */
const long = (id: number, hasAnswer = false): VoiceMessage => ({
  id,
  text: `Сообщение ${id}. ${'Подробности о том, что неудобно. '.repeat(14)}`,
  page: 'Заявки',
  state: 'open',
  at: `2026-12-${10 + id}T07:00:00.000Z`,
  files: [],
  replies: hasAnswer
    ? [
        {
          id: id * 10,
          from: 'team',
          text: 'Смотрим.',
          files: [],
          at: `2026-12-${10 + id}T09:00:00.000Z`,
          isUnread: true,
        },
      ]
    : [],
})

/* A talk about «Транзакции» some hours old. */
const talk = (hours: number): VoiceMessage => ({
  id: 5,
  text: 'Где итог по оплатам?',
  page: 'Транзакции',
  state: 'answered',
  at: ago(hours + 1),
  files: [],
  replies: [{ id: 50, from: 'team', text: 'Под таблицей.', files: [], at: ago(hours) }],
})

const talking = (...messages: VoiceMessage[]): Api => apiOf({ summary: summaryOf({ unread: 0 }), messages })

interface Open extends BrowserContextOptions {
  api?: Api
  /** The summary the portal brings with its first read. */
  seed?: VoiceSummary
  /** The page's HTML as the server would have it with other settings. */
  rewrite?: (html: string) => string
}

describe.each(engines)('$name', ({ name, launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let api: Api
  let scripts: Promise<string>[]

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  async function open(
    path = '/transactions',
    { api: own = apiOf(), seed, rewrite, ...options }: Open = {},
  ): Promise<void> {
    api = own
    scripts = []
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'ru-RU',
      timezoneId: 'UTC',
      colorScheme: 'light',
      ...options,
    })
    await serveApi(context, api, fixture.origin)
    if (rewrite) {
      await context.route(`${fixture.origin}${path}`, async (route) => {
        const response = await route.fetch()
        await route.fulfill({ response, body: rewrite(await response.text()) })
      })
    }
    if (seed) {
      await context.addInitScript((value) => localStorage.setItem('fixture:seed', value), JSON.stringify(seed))
    }
    context.on('response', (response) => {
      if (new URL(response.url()).pathname.endsWith('.js')) scripts.push(response.text().catch(() => ''))
    })
    page = await context.newPage()
    /* A clock that goes on: Vue skips a second listener of an event made in the same millisecond. */
    await page.clock.install({ time: NOW })
    await page.goto(`${fixture.origin}${path}`)
    await page.getByRole('heading', { level: 1 }).or(page.getByText('Оплата по счёту 1204')).first().waitFor()
  }

  const sidebar = (): Locator => page.getByTestId('sidebar')
  const line = (kind: 'news' | 'say', inside: Locator = sidebar()): Locator =>
    inside.locator(`[data-voice-line=${kind}]`)
  const dot = (kind: 'news' | 'say'): Locator => line(kind).locator('[data-voice-dot]')
  const card = (): Locator => page.locator('[data-nuxt-stack-voice-card]')
  const panel = (): Locator => page.getByRole('dialog', { name: 'Чат с поддержкой' })
  const field = (): Locator => panel().getByRole('textbox', { name: 'Сообщение' })
  const send = (): Locator => panel().getByRole('button', { name: 'Отправить', exact: true })
  const bubbles = (): Locator => panel().locator('[data-voice-side]')
  const row = (key: string): Locator => panel().locator(`[data-voice-row="${key}"]`)
  const scroller = (): Locator => panel().locator('[data-voice-scroller]')
  const down = (): Locator => panel().locator('[data-voice-down]')
  const chip = (): Locator => panel().locator('[data-voice-about-chip]')
  const about = (): Locator => page.locator('[data-voice-about]')
  const attached = (): Locator => about().getByRole('list', { name: 'Приложится само' }).getByRole('listitem')
  const quoting = (): Locator => panel().locator('[data-voice-quoting]')
  const alert = (words: string): Locator => panel().getByRole('alert').filter({ hasText: words })
  const writes = (path: string) => api.writes.filter((write) => write.path === path)
  const posted = () =>
    api.writes.filter(({ path }) => path.startsWith(MESSAGE) && path !== READ).map(({ path, body }) => ({ path, body }))
  const reads = (path: string): number => api.reads.filter((read) => read === path).length
  const textOf = async (place: Locator): Promise<string> => (await place.innerText()).replaceAll(/\s+/gu, ' ').trim()
  const box = (place: Locator): Promise<DOMRect> =>
    place.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect)
  const still = (): Promise<unknown> =>
    page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => {})),
      ),
    )

  async function until(read: () => unknown, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 100 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }

  async function openPanel(inside?: Locator): Promise<void> {
    await line('say', inside).click()
    await field().waitFor()
    await still()
  }

  async function openAbout(): Promise<void> {
    await chip().click()
    await about().waitFor()
    await still()
  }

  /* Whether a bubble is within the feed's window. */
  async function inSight(key: string): Promise<boolean> {
    const [own, view] = await Promise.all([box(row(key)), box(scroller())])
    return own.top >= view.top - 1 && own.bottom <= view.bottom + 1
  }

  async function submit(text: string): Promise<void> {
    await field().fill(text)
    await field().press('Enter')
  }

  async function openCard(): Promise<void> {
    await line('news').click()
    await card()
      .getByRole('link', { name: /Все обновления/u })
      .waitFor()
    await still()
  }

  async function closed(): Promise<void> {
    await page.keyboard.press('Escape')
    await panel().waitFor({ state: 'detached' })
  }

  async function collapse(): Promise<void> {
    await sidebar().getByRole('button', { name: 'Свернуть меню' }).click()
    await until(async () => (await box(sidebar())).width, 64)
    await page.mouse.move(700, 300)
    await still()
  }

  async function violations(): Promise<string[]> {
    await still()
    if (!(await page.evaluate('Boolean(globalThis.axe)'))) await page.evaluate(axe)
    return page.evaluate(async () => {
      /* Under an open dialog `body` clips to nothing, and axe would call all of it hidden. */
      for (const element of [document.documentElement, document.body]) {
        element.style.setProperty('overflow', 'visible', 'important')
      }
      const engine = (window as unknown as { axe: typeof axeCore }).axe
      const found = await engine.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      })
      return found.violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' | ')}`)
    })
  }

  test('two lines at the bottom of the sidebar, a dot on each while something is new', async () => {
    await open()
    await dot('news').waitFor()
    await dot('say').waitFor()
    expect(await line('news').getAttribute('aria-label')).toBe('Что нового: есть непрочитанное')
    expect(await line('say').getAttribute('aria-label')).toBe('Чат с поддержкой: есть ответ')
    const [news, say, footer] = await Promise.all([
      box(line('news')),
      box(line('say')),
      box(sidebar().locator('[data-slot=footer]')),
    ])
    expect(news.bottom).toBeLessThanOrEqual(say.top)
    expect(say.bottom).toBeLessThanOrEqual(footer.bottom)
    expect(footer.bottom).toBe(800)
  })

  test('an entry leading where the menu has no page is neither counted nor shown', async () => {
    const own = summaryOf({ news: NEWS.slice(2), unread: 0 })
    await open('/transactions', { api: apiOf({ summary: own }) })
    await until(() => api.reads.includes('/api/voice'), true)
    await openCard()
    expect(await dot('news').count()).toBe(0)
    expect(await card().getByRole('listitem').count()).toBe(2)
    expect(await card().innerText()).not.toContain('Инвентаризация склада')
  })

  test('the card: beside the menu, the newest three with the unread marked; closing marks the newest seen', async () => {
    await open()
    await dot('news').waitFor()
    await openCard()
    const [shown, menu] = await Promise.all([box(card()), box(sidebar())])
    expect(shown.left).toBeGreaterThanOrEqual(menu.right)
    const items = card().getByRole('listitem')
    expect((await items.allInnerTexts()).map((text) => text.replaceAll(/\s+/gu, ' '))).toEqual([
      'Новое: Отбор по статусу в заявках 26 дек. Нажмите на статус над таблицей: останутся только такие заявки. Попробовать в заявках',
      'Новое: Счета скачиваются одним файлом 26 дек. Отметьте несколько строк и скачайте всё разом, одним PDF. Открыть документы',
      'Транзакции стали понятнее 24 дек. Видно, кто платил, за что и когда пришли деньги.',
    ])
    expect(
      await card()
        .getByRole('link', { name: /Все обновления/u })
        .innerText(),
    ).toContain('285')
    expect(writes(SEEN)).toEqual([])
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await until(() => dot('news').count(), 0)
    expect(writes(SEEN).map(({ body }) => body)).toEqual([{ version: '2026.12.26-2' }])
    /* Seen once, nothing more to write. */
    await openCard()
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    expect(writes(SEEN)).toHaveLength(1)
  })

  test('with more unread than three the card shows up to five', async () => {
    await open('/transactions', { api: apiOf({ summary: summaryOf({ seen: null }) }) })
    await dot('news').waitFor()
    await openCard()
    expect(await card().getByRole('listitem').count()).toBe(4)
    expect(await card().locator('[data-voice-unseen]').count()).toBe(4)

    /* Read on another device meanwhile: the marks go, the card stays as high as it is. */
    api.summary = summaryOf({ seen: NEWS[0]!.version })
    await page.evaluate(() => (globalThis as unknown as { signal: () => Promise<void> }).signal())
    await until(() => card().locator('[data-voice-unseen]').count(), 0)
    expect(await card().getByRole('listitem').count()).toBe(4)
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await openCard()
    expect(await card().getByRole('listitem').count()).toBe(3)
  })

  test('a refused mark brings the dot back without a word', async () => {
    await open('/transactions', { api: apiOf({ summary: summaryOf({ unread: 0 }) }) })
    await dot('news').waitFor()
    const refusal = Promise.withResolvers<Fault>()
    api.fault = (_method, path) => (path === SEEN ? refusal.promise : undefined)
    await openCard()
    await page.keyboard.press('Escape')
    /* The dot goes while the request is still on its way. */
    await until(() => dot('news').count(), 0)
    expect(writes(SEEN)).toHaveLength(1)
    refusal.resolve('refuse')
    await dot('news').waitFor()
    await page.waitForTimeout(300)
    expect(await page.getByRole('alert').count()).toBe(0)
  })

  test('a link of the card leads where the entry works, one without a page to the feed', async () => {
    await open()
    await dot('news').waitFor()
    await openCard()
    await card()
      .getByRole('link', { name: /Отбор по статусу/u })
      .click()
    await page.waitForURL('**/orders')
    await card().waitFor({ state: 'detached' })
    await openCard()
    await card()
      .getByRole('link', { name: /Транзакции стали понятнее/u })
      .click()
    await page.waitForURL('**/updates#v2026-12-24-3')
  })

  test('a new message has its page above the field: what attaches itself is behind it, a cross takes a line away', async () => {
    await open('/transactions?status=paid')
    await openPanel()
    expect(await textOf(chip())).toBe('О странице Транзакции')
    await openAbout()
    await until(() => attached().count(), 3)
    const lines = (await attached().allInnerTexts()).map((text) => text.replaceAll(/\s+/gu, ' ').trim())
    expect(lines.slice(0, 2)).toEqual(['Период Декабрь 2026', 'Экран 1280×800, светлая тема'])
    expect(lines[2]).toMatch(/^Версия [\w.-]+, (?:Chrome|Safari) \d+$/u)
    await about().getByRole('button', { name: 'Не прикладывать: Экран' }).click()
    await until(() => attached().count(), 2)
    await page.keyboard.press('Escape')
    await about().waitFor({ state: 'detached' })
    expect(await panel().count()).toBe(1)
    await submit('  Не хватает отбора по оплате  ')
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]!.body).toEqual({
      text: 'Не хватает отбора по оплате',
      page: 'Транзакции',
      path: '/transactions?status=paid',
      context: [
        { icon: 'i-lucide-calendar', label: 'Период', value: 'Декабрь 2026' },
        { label: 'Версия', value: expect.stringMatching(/, (?:Chrome|Safari) \d+$/u) },
      ],
      files: [],
    })
    await until(() => field().inputValue(), '')
    await until(() => row('m102').getByText('Отправлено', { exact: true }).count(), 1)
    expect(await textOf(row('m102'))).toContain('Не хватает отбора по оплате')
    /* The talk goes on: what follows is no new message. */
    await until(() => chip().count(), 0)
  })

  test('each attached line has its icon; the page can be changed, and the portal’s lines go only with the screen', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await openAbout()
    const labels = async (): Promise<string[]> =>
      (await attached().allInnerTexts()).map((text) => text.trim().split(/\s+/u)[0]!)
    await until(labels, ['Период', 'Экран', 'Версия'])
    expect(
      await attached().evaluateAll((items) =>
        items.map((item) => item.querySelector(':scope > :is(svg, .iconify)') !== null),
      ),
    ).toEqual([true, true, true])
    const choose = (option: string): Promise<void> => about().getByRole('radio', { name: option }).click()
    await choose('Заявки')
    await until(labels, ['Экран', 'Версия'])
    await until(() => textOf(chip()), 'О странице Заявки')
    await choose('Транзакции')
    await until(labels, ['Период', 'Экран', 'Версия'])
    await choose('Весь портал')
    await until(labels, ['Экран', 'Версия'])
    await until(() => textOf(chip()), 'Обо всём портале')
    await page.keyboard.press('Escape')
    await submit('Неудобно везде')
    await until(() => writes(MESSAGE).length, 1)
    const sent = writes(MESSAGE)[0]!.body as SendBody
    expect([sent.page, sent.context.map(({ label }) => label)]).toEqual(['Весь портал', ['Экран', 'Версия']])
  })

  test('the page before, the menu and «Весь портал» can be chosen; the address keeps its query, 500 at most', async () => {
    await open('/orders?filter=new', { api: quiet() })
    await sidebar().getByRole('link', { name: 'Документы' }).click()
    await page.waitForURL('**/documents')
    await openPanel()
    expect(await textOf(chip())).toBe('О странице Документы')
    await openAbout()
    expect(await about().locator('label').allInnerTexts()).toEqual([
      'Документы',
      'Заявки',
      'Главная',
      'Транзакции',
      'Весь портал',
    ])
    await about().getByRole('radio', { name: 'Заявки' }).click()
    await page.keyboard.press('Escape')
    await submit('Не видно даты')
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]!.body).toMatchObject({ page: 'Заявки', path: '/orders?filter=new' })
    await context.close()
    await open(`/documents?q=${'x'.repeat(600)}`, { api: quiet() })
    await openPanel()
    await submit('Долгий поиск')
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]!.body).toMatchObject({ page: 'Документы', path: '/documents' })
  })

  test('a talk of the last days goes on about its page; about another page a new message starts', async () => {
    await open('/transactions', { api: talking(talk(30)) })
    await openPanel()
    await until(() => bubbles().count(), 2)
    expect(await chip().count()).toBe(0)
    await submit('И по картам тоже')
    const screen = { page: 'Транзакции', path: '/transactions' }
    await until(
      () => posted(),
      [{ path: `${MESSAGE}/5/replies`, body: { text: 'И по картам тоже', ...screen, files: [] } }],
    )
    await context.close()
    await open('/documents', { api: talking({ ...talk(30), replies: [] }) })
    await openPanel()
    await chip().waitFor()
    await submit('Не открывается акт')
    await until(() => posted().map(({ path }) => path), [MESSAGE])
  })

  test('the team has asked: the answer goes to its talk from any page, and says from which', async () => {
    await open('/documents?year=2026', { api: talking(talk(30)) })
    await openPanel()
    await until(() => bubbles().count(), 2)
    expect(await chip().count()).toBe(0)
    await submit('Получилось, спасибо!')
    await until(
      () => posted(),
      [
        {
          path: `${MESSAGE}/5/replies`,
          body: { text: 'Получилось, спасибо!', page: 'Документы', path: '/documents?year=2026', files: [] },
        },
      ],
    )
  })

  test('several go one after another into one talk, each with its clock until it is written', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    const held = Promise.withResolvers<Fault | void>()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? held.promise : undefined)
    await submit('Первое')
    await submit('Второе')
    await until(() => field().inputValue(), '')
    await until(() => bubbles().filter({ hasText: 'Отправляется' }).count(), 2)
    await page.waitForTimeout(300)
    expect(posted()).toHaveLength(1)
    /* The second will go where the first goes: no page above the field. */
    expect(await chip().count()).toBe(0)
    api.fault = undefined
    held.resolve()
    await until(() => posted().map(({ path }) => path), [MESSAGE, `${MESSAGE}/102/replies`])
    await until(() => bubbles().filter({ hasText: 'Отправляется' }).count(), 0)
    const texts = (await bubbles().allInnerTexts()).map((text) => text.replaceAll(/\s+/gu, ' '))
    expect(texts.slice(-2).map((text) => /Первое|Второе/u.exec(text)?.[0])).toEqual(['Первое', 'Второе'])
  })

  test('a failed one stays in its place and holds those behind; «Повторить» sends them in their order', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? 'refuse' : undefined)
    await submit('Первое')
    await alert('Не отправилось').waitFor()
    await submit('Второе')
    await panel().getByText('Ждёт предыдущее').waitFor()
    await page.waitForTimeout(300)
    expect(posted()).toHaveLength(1)
    api.fault = undefined
    await panel().getByRole('button', { name: 'Повторить' }).click()
    /* The button is gone, the person stays in the field. */
    await until(() => field().evaluate((element) => element === document.activeElement), true)
    await until(() => posted().map(({ path }) => path), [MESSAGE, MESSAGE, `${MESSAGE}/102/replies`])
    const [first, second] = writes(MESSAGE)
    expect(second!.key).toBe(first!.key)
    await until(() => panel().getByRole('alert').count(), 0)
  })

  test('«Удалить» gives a failed one up: the one behind goes on as if alone', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? 'refuse' : undefined)
    await submit('Первое')
    await alert('Не отправилось').waitFor()
    await submit('Второе')
    api.fault = undefined
    await panel().getByRole('button', { name: 'Удалить' }).click()
    await until(() => posted().map(({ path }) => path), [MESSAGE, MESSAGE])
    expect(writes(MESSAGE)[1]!.body).toMatchObject({ text: 'Второе' })
    await until(() => bubbles().filter({ hasText: 'Первое' }).count(), 0)
  })

  test('the answer was lost: tried again after a quarter of an hour it goes under its key; read in the list it leaves by itself', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    let isLost = true
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE && isLost ? 'drop' : undefined)
    await submit('Первое')
    await alert('Связь оборвалась').waitFor()
    await page.clock.runFor(15 * 60_000)
    await panel().getByRole('button', { name: 'Повторить' }).click()
    await until(() => writes(MESSAGE).length, 2)
    await alert('Связь оборвалась').waitFor()
    expect(writes(MESSAGE)[1]!.key).toBe(writes(MESSAGE)[0]!.key)
    /* The server had written it all the same. */
    isLost = false
    const { body, key } = writes(MESSAGE)[0]!
    api.messages = [{ ...messageOf(102, body as SendBody, new Date(NOW).toISOString()), key: key! }, ...api.messages]
    await page.clock.runFor(16_000)
    await until(() => panel().getByRole('alert').count(), 0)
    await until(() => bubbles().filter({ hasText: 'Первое' }).count(), 1)
    /* It holds nobody any more. */
    await submit('Второе')
    await until(() => posted().at(-1)!.path, `${MESSAGE}/102/replies`)
    expect(writes(MESSAGE)).toHaveLength(2)
  })

  test('a reload gives back what did not go, in its order and under its key', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? 'refuse' : undefined)
    await submit('Первое')
    await alert('Не отправилось').waitFor()
    await submit('Второе')
    await panel().getByText('Ждёт предыдущее').waitFor()
    await field().fill('недописанное')
    const { key } = writes(MESSAGE)[0]!
    await page.reload()
    await openPanel()
    await alert('Не отправилось').first().waitFor()
    expect(await field().inputValue()).toBe('недописанное')
    api.fault = undefined
    await panel().getByRole('button', { name: 'Повторить' }).first().click()
    await until(() => posted().map(({ path }) => path), [MESSAGE, MESSAGE, `${MESSAGE}/102/replies`])
    expect(writes(MESSAGE)[1]!.key).toBe(key)
    expect(posted().map(({ body }) => (body as SendBody).text)).toEqual(['Первое', 'Первое', 'Второе'])
    await until(() => panel().getByRole('alert').count(), 0)
    await page.reload()
    await openPanel()
    await until(() => bubbles().filter({ hasText: 'Первое' }).count(), 1)
    expect(await panel().getByRole('alert').count()).toBe(0)
  })

  test('a second tab leaves alone what the first is sending; when the first is gone, the words are in the next one', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    const held = Promise.withResolvers<undefined>()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? held.promise : undefined)
    await submit('Первое')
    await submit('Второе')
    await until(() => writes(MESSAGE).length, 1)
    const first = page
    page = await context.newPage()
    await page.goto(`${fixture.origin}/transactions`)
    await openPanel()
    await row('m1').waitFor()
    await page.waitForTimeout(500)
    expect(
      await bubbles()
        .filter({ hasText: /Первое|Второе/u })
        .count(),
    ).toBe(0)
    expect(posted()).toHaveLength(1)
    await first.close()
    await page.reload()
    await openPanel()
    await bubbles().filter({ hasText: 'Первое' }).waitFor()
    await panel().getByText('Ждёт предыдущее').waitFor()
    expect(posted()).toHaveLength(1)
    held.resolve(undefined)
  })

  test('«Изменить» puts the words of a failed one back into the field, with what they answered', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await row('r7').hover()
    await row('r7').getByRole('button', { name: 'Ответить' }).click()
    api.fault = (method, path) => (method === 'POST' && path.endsWith('/replies') ? 'refuse' : undefined)
    await submit('Да, так')
    await alert('Не отправилось').waitFor()
    expect(await quoting().count()).toBe(0)
    await field().fill('и ещё')
    await panel().getByRole('button', { name: 'Изменить' }).click()
    await until(() => field().inputValue(), 'Да, так\nи ещё')
    await quoting().waitFor()
    expect(await panel().getByRole('alert').count()).toBe(0)
  })

  test('by the keyboard alone: from the line of the menu to «Отправить», and the focus comes back', async () => {
    await open('/transactions', { api: quiet() })
    await dot('news').waitFor()
    const focused = () =>
      page.evaluate(() => {
        const element = document.activeElement
        return (
          element?.getAttribute('data-voice-line') ??
          element?.getAttribute('aria-label') ??
          element?.textContent?.trim()
        )
      })
    const tabTo = async (what: string): Promise<void> => {
      for (let press = 0; press < 60 && (await focused()) !== what; press += 1) await page.keyboard.press('Tab')
      expect(await focused()).toBe(what)
    }
    const isInField = () => field().evaluate((element) => element === document.activeElement)
    await tabTo('say')
    await page.keyboard.press('Enter')
    await field().waitFor()
    await until(isInField, true)
    await page.keyboard.type('Не листается список')
    await tabTo('Отправить')
    await page.keyboard.press('Enter')
    await until(() => writes(MESSAGE).length, 1)
    /* The button gave way to the microphone: the focus is back in the field. */
    await until(isInField, true)
    await closed()
    await until(focused, 'say')
  })

  test('Enter sends, Shift+Enter starts a new line, a composed letter ends without sending', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await field().fill('Первая строка')
    await field().press('Shift+Enter')
    await page.keyboard.type('вторая')
    await field().evaluate((element) =>
      element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })),
    )
    await page.waitForTimeout(300)
    expect(posted()).toEqual([])
    await field().press('Enter')
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]!.body).toMatchObject({ text: 'Первая строка\nвторая' })
  })

  test('on a finger’s screen Enter starts a new line; the button sends', async () => {
    await open('/transactions', {
      api: quiet(),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    await page.locator('[data-slot=toggle]:visible').first().click()
    await openPanel(page.getByRole('dialog').first())
    await field().fill('Одна')
    await field().press('Enter')
    await page.keyboard.type('две')
    await page.waitForTimeout(300)
    expect(posted()).toEqual([])
    await send().tap()
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]!.body).toMatchObject({ text: 'Одна\nдве' })
  })

  test('a paste that is too long stays whole, is said and does not go', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await submit(`${'а'.repeat(4000)} конец`)
    await panel().getByText('Слишком длинно: до 4000 знаков, лишних 6').waitFor()
    expect(await field().inputValue()).toEndWith(' конец')
    expect(await send().isDisabled()).toBe(true)
    expect(writes(MESSAGE)).toEqual([])
    await submit('а'.repeat(4000))
    await until(() => writes(MESSAGE).length, 1)
  })

  test('a repeated press and a lost answer send once: the same operation key', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    const lost = Promise.withResolvers<Fault>()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? lost.promise : undefined)
    await submit('Пропал номер счёта')
    await field().press('Enter')
    await page.waitForTimeout(300)
    expect(writes(MESSAGE)).toHaveLength(1)
    lost.resolve('drop')
    await alert('Связь оборвалась').waitFor()
    await closed()
    /* The screen has changed meanwhile: the same words still go as the same message. */
    await page.setViewportSize({ width: 1100, height: 700 })
    api.fault = undefined
    await openPanel()
    await panel().getByRole('button', { name: 'Повторить' }).click()
    await until(() => writes(MESSAGE).length, 2)
    const [first, second] = writes(MESSAGE)
    expect(first!.key).toBeString()
    expect(second!.key).toBe(first!.key)
    expect(second!.body).toEqual(first!.body)
    await until(() => panel().getByRole('alert').count(), 0)
  })

  test('a 500 on every request and no network: words are said, nothing written is lost', async () => {
    const broken = apiOf()
    broken.fault = () => 'refuse'
    await open('/transactions', { api: broken })
    await line('news').click()
    await card().getByRole('alert').filter({ hasText: 'Не удалось загрузить новости' }).waitFor()
    await card().getByRole('button', { name: 'Повторить' }).waitFor()
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await openPanel()
    await alert('Не удалось загрузить переписку').waitFor()
    await submit('Не открывается акт сверки')
    await alert('Не отправилось').waitFor()
    await context.setOffline(true)
    api.fault = () => 'drop'
    const own = panel().locator('[data-voice-row^="o"]')
    await own.getByRole('button', { name: 'Повторить' }).click()
    await alert('Связь оборвалась').waitFor()
    expect(await textOf(own)).toContain('Не открывается акт сверки')
    expect(writes(SEEN)).toEqual([])
  })

  test('files: the button, a drop, a screenshot from the clipboard; their keys go with the message', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await panel()
      .locator('input[type=file]')
      .setInputFiles({ name: 'акт.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    const taken = await field().evaluate((element) => {
      const file = (fileName: string) => {
        const data = new DataTransfer()
        data.items.add(new File(['png'], fileName, { type: 'image/png' }))
        return data
      }
      const drop = new DragEvent('drop', { dataTransfer: file('схема.png'), bubbles: true, cancelable: true })
      element.dispatchEvent(drop)
      const paste = new ClipboardEvent('paste', { clipboardData: file('image.png'), bubbles: true, cancelable: true })
      element.dispatchEvent(paste)
      return [drop.defaultPrevented, paste.defaultPrevented]
    })
    expect(taken).toEqual([true, true])
    for (const fileName of ['акт.pdf', 'схема.png', 'Снимок экрана.png']) {
      await panel()
        .getByRole('button', { name: `Убрать «${fileName}»` })
        .waitFor()
    }
    await submit('Не сходится сумма')
    await until(() => writes(MESSAGE).length, 1)
    expect(writes('/api/voice/files').map(({ body }) => (body as { name: string }).name)).toEqual([
      'акт.pdf',
      'схема.png',
      'Снимок экрана.png',
    ])
    expect(writes(MESSAGE)[0]!.body).toMatchObject({
      files: [{ key: 'voice/1' }, { key: 'voice/2' }, { key: 'voice/3' }],
    })
    await until(
      () =>
        panel()
          .getByRole('button', { name: /^Убрать/u })
          .count(),
      0,
    )
  })

  test('the words of the field outlive closing and a reload, and are the person’s own', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await field().fill('черновик о счетах')
    await closed()
    await openPanel()
    expect(await field().inputValue()).toBe('черновик о счетах')
    await page.reload()
    await openPanel()
    await until(() => field().inputValue(), 'черновик о счетах')
    api.summary = summaryOf({ unread: 0, person: 'u2' })
    await page.reload()
    await openPanel()
    await until(() => bubbles().count(), 3)
    expect(await field().inputValue()).toBe('')
  })

  test('of a draft the version before kept, the words of the new message are taken, the rest is dropped', async () => {
    await open('/transactions', { api: quiet() })
    await page.evaluate(() =>
      localStorage.setItem(
        'nuxt-stack:voice:draft:u1',
        JSON.stringify({ text: 'черновик', replies: [[1, 'дописанное']], about: '/orders' }),
      ),
    )
    await page.reload()
    await openPanel()
    await until(() => field().inputValue(), 'черновик')
    expect(await page.evaluate(() => localStorage.getItem('nuxt-stack:voice:draft:u1'))).toBe('{"text":"черновик"}')
  })

  test('the feed: a pill for each day, the person right and the team left, the ticks and «Взяли в работу»', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await until(() => bubbles().count(), 3)
    expect(await panel().locator('[data-voice-day]').allInnerTexts()).toEqual([
      '19 декабря',
      '23 декабря',
      '26 декабря',
    ])
    expect(await panel().locator('[data-voice-taken]').allInnerTexts()).toEqual(['Взяли в работу'])
    const sides = await bubbles().evaluateAll((all) =>
      all.map((element) => {
        const bubble = element.querySelector('[data-voice-bubble]')!.getBoundingClientRect()
        const { left, right } = element.getBoundingClientRect()
        return [element.getAttribute('data-voice-row'), right - bubble.right < bubble.left - left ? 'right' : 'left']
      }),
    )
    expect(sides).toEqual([
      ['m1', 'right'],
      ['m2', 'right'],
      ['r7', 'left'],
    ])
    await until(() => row('m1').getByText('Прочитано командой').count(), 1)
    expect(await row('m2').getByText('Прочитано командой').count()).toBe(1)
    expect(await textOf(row('r7'))).toContain('Транзакции: отбор по оплате')
    /* The answer stands right under its question: no quote. */
    expect(await row('r7').locator('[data-voice-quote]').count()).toBe(0)
    await submit('Спасибо')
    await until(() => bubbles().last().getByText('Отправлено', { exact: true }).count(), 1)
  })

  test('an answer under a foreign question quotes its own; a press on the quote leads there', async () => {
    const asked = {
      ...long(1),
      replies: [{ id: 10, from: 'team' as const, text: 'Смотрим.', files: [], at: ago(100) }],
    }
    await open('/transactions', { api: talking(long(5), long(4), long(3), long(2), asked) })
    await openPanel()
    const quote = row('r10').locator('[data-voice-quote]')
    await until(() => inSight('r10'), true)
    expect(await textOf(quote)).toContain('Вы Сообщение 1.')
    expect(await inSight('m1')).toBe(false)
    await quote.click()
    await until(() => inSight('m1'), true)
    expect(await row('m1').locator('[data-voice-bubble]').getAttribute('class')).toContain('ring-2')
  })

  test('«Ответить» quotes a bubble above the field; Escape takes the quote away first, then shuts the panel', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await row('r7').hover()
    await row('r7').getByRole('button', { name: 'Ответить' }).click()
    expect(await textOf(quoting())).toContain('Команда my-app Сделали.')
    await until(() => field().evaluate((element) => element === document.activeElement), true)
    await page.keyboard.press('Escape')
    await quoting().waitFor({ state: 'detached' })
    expect(await panel().count()).toBe(1)
    await row('r7').getByRole('button', { name: 'Ответить' }).click()
    await submit('Да, так удобно')
    await until(
      () => posted(),
      [
        {
          path: `${MESSAGE}/2/replies`,
          body: { text: 'Да, так удобно', page: 'Транзакции', path: '/transactions', quoted: 7, files: [] },
        },
      ],
    )
    await quoting().waitFor({ state: 'detached' })
    await until(() => bubbles().last().locator('[data-voice-quote]').count(), 1)
    await closed()
  })

  test('«Ответить» is reached by the keyboard', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await until(() => bubbles().count(), 3)
    const onReply = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Ответить')
    for (let press = 0; press < 40 && !(await onReply()); press += 1) await page.keyboard.press('Shift+Tab')
    expect(await onReply()).toBe(true)
    await page.keyboard.press('Enter')
    await quoting().waitFor()
  })

  test('a finger presses a bubble: «Ответить» and «Скопировать текст», without raising the keyboard', async () => {
    await open('/transactions?own=', {
      api: quiet(),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    await page.evaluate(() => {
      navigator.clipboard.writeText = async (text) => void Object.assign(window, { copied: text })
    })
    await page.getByRole('button', { name: 'Своя кнопка' }).click()
    await field().waitFor()
    await still()
    const bubble = row('r7').locator('[data-voice-bubble]')
    const menu = page.locator('[data-voice-menu]')
    await bubble.tap({ position: { x: 20, y: 12 } })
    await menu.waitFor()
    expect(await violations()).toEqual([])
    await menu.getByRole('button', { name: 'Скопировать текст' }).tap()
    await menu.waitFor({ state: 'detached' })
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toStartWith('Сделали.')
    await page.waitForTimeout(500)
    await bubble.tap({ position: { x: 60, y: 30 } })
    await menu.getByRole('button', { name: 'Ответить' }).tap()
    await quoting().waitFor()
    expect(await page.evaluate(() => document.activeElement?.matches('input, textarea'))).toBe(false)
  })

  test('the keyboard takes the screen: the last bubble stays above the field, which grows to several lines', async () => {
    const messages = [long(6), long(5), long(4), long(3), long(2), long(1)]
    await open('/transactions?own=', {
      api: talking(...messages),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    await page.getByRole('button', { name: 'Своя кнопка' }).click()
    await row('m6').waitFor()
    await still()
    await until(() => inSight('m6'), true)
    /* The bubble is higher than what the keyboard leaves of the feed: its end is what has to be seen. */
    const endInSight = async (): Promise<boolean> => {
      const [own, view] = await Promise.all([box(row('m6')), box(scroller())])
      return own.bottom > view.top && own.bottom <= view.bottom + 1
    }
    const above = async (): Promise<boolean> => (await box(row('m6'))).bottom <= (await box(field())).top
    await keyboard(page, '430px')
    await until(endInSight, true)
    await until(above, true)
    const one = (await box(field())).height
    /* Typed line by line, as a person writes: the field is measured anew at every letter. */
    await field().pressSequentially('Первая\nвторая\nтретья\nчетвёртая')
    await until(async () => (await box(field())).height >= one * 2.5, true)
    await until(above, true)
    await field().pressSequentially(' строка')
    await page.waitForTimeout(300)
    await until(endInSight, true)
    expect(await down().count()).toBe(0)
    await field().fill('')
    await keyboard(page)
    await until(() => inSight('m6'), true)
  })

  test('a turned phone leaves the feed at its end, with the keyboard or without it', async () => {
    const messages = [long(6), long(5), long(4), long(3), long(2), long(1)]
    await open('/transactions?own=', {
      api: talking(...messages),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    await page.getByRole('button', { name: 'Своя кнопка' }).click()
    await row('m6').waitFor()
    await still()
    await until(() => inSight('m6'), true)
    const atEnd = () =>
      scroller().evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)
    for (const [width, height, shown] of [
      [844, 390, '390px'],
      [390, 844, '844px'],
      [844, 390, '130px'],
      [390, 844, '430px'],
    ] as const) {
      await keyboard(page, shown)
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(300)
      expect(await atEnd()).toBeLessThan(2)
      expect(await down().count()).toBe(0)
    }
  })

  test('the menu of a pressed bubble is whole on the screen, at the top edge and at the bottom one', async () => {
    const messages = [long(6), long(5), long(4), long(3), long(2), long(1)]
    await open('/transactions?own=', {
      api: talking(...messages),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    await page.getByRole('button', { name: 'Своя кнопка' }).click()
    await row('m6').waitFor()
    await still()
    const menu = page.locator('[data-voice-menu]')
    const isWhole = async (): Promise<boolean> => {
      const { top, bottom, left, right } = await box(menu)
      return top >= 0 && left >= 0 && right <= 390 && bottom <= 844
    }
    const press = async (key: string, y: number): Promise<void> => {
      await row(key)
        .locator('[data-voice-bubble]')
        .tap({ position: { x: 20, y } })
      await menu.waitFor()
      await still()
      expect(await isWhole()).toBe(true)
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'detached' })
      /* No finger is back within a frame or two of the close. */
      await page.waitForTimeout(150)
    }
    const own = await box(row('m6'))
    await press('m6', own.height - 12)
    /* The topmost bubble, only its lower end below the head. */
    await scroller().evaluate((element) => {
      element.scrollTop = element.querySelector<HTMLElement>('[data-voice-row="m3"]')!.offsetTop
    })
    const [first, view] = await Promise.all([box(row('m2')), box(scroller())])
    expect(first.top).toBeLessThan(view.top)
    await press('m2', first.height - 12)
  })

  test('nothing said yet: the greeting of the team, drawn by the tab and sent nowhere', async () => {
    await open('/transactions', { api: apiOf({ summary: summaryOf({ unread: 0, hasFiles: false }), messages: [] }) })
    await openPanel()
    const greeting = panel().locator('[data-voice-greeting]')
    await greeting.waitFor()
    expect(await textOf(greeting)).toContain('Что неудобно или чего не хватает? Ответим здесь же.')
    expect(await panel().locator('input[type=file]').count()).toBe(0)
    await page.waitForTimeout(300)
    expect(api.writes).toEqual([])
    await submit('Привет')
    await greeting.waitFor({ state: 'detached' })
    await until(() => posted().map(({ path }) => path), [MESSAGE])
  })

  test('a portal whose people write to somebody else too says so in the greeting', async () => {
    await open('/transactions?greet', {
      api: apiOf({ summary: summaryOf({ unread: 0, hasFiles: false }), messages: [] }),
    })
    await openPanel()
    expect(await textOf(panel().locator('[data-voice-greeting]'))).toContain(
      'Ответим здесь же. О заявках пишите в «Чаты».',
    )
  })

  test('read again while open, one at a time and silent on failure; not when shut', async () => {
    await open('/transactions?watch', { api: quiet() })
    /* What the page has got by now: a slow answer holds the clock of the next read, and a failure its retry. */
    const answers: number[] = []
    context.on('requestfinished', async (request) => {
      if (request.method() !== 'GET' || new URL(request.url()).pathname !== MESSAGE) return
      answers.push((await request.response())!.status())
    })
    const answered = async (): Promise<void> => {
      await until(() => answers.length, reads(MESSAGE))
      await page.waitForTimeout(300)
    }
    await openPanel()
    await until(() => bubbles().count(), 3)
    await answered()
    const first = reads(MESSAGE)
    await page.clock.fastForward(15_000)
    await until(() => reads(MESSAGE), first + 1)
    await answered()
    const held = Promise.withResolvers<void>()
    api.fault = (method, path) => (method === 'GET' && path === MESSAGE ? held.promise : undefined)
    await page.clock.fastForward(15_000)
    await until(() => reads(MESSAGE), first + 2)
    await page.clock.fastForward(30_000)
    await page.waitForTimeout(300)
    expect(reads(MESSAGE)).toBe(first + 2)
    api.fault = (method, path) => (method === 'GET' && path === MESSAGE ? 'gateway' : undefined)
    held.resolve()
    await answered()
    await page.clock.fastForward(15_000)
    await until(() => answers.includes(503), true)
    await page.clock.runFor(1000)
    await page.waitForTimeout(300)
    expect(await panel().getByRole('alert').count()).toBe(0)
    expect(await page.evaluate(() => (window as unknown as { notes: string[] }).notes)).toEqual([])
    /* The failed read is tried anew until it is answered, panel or no panel: what comes after that would be a read of its own. */
    api.fault = undefined
    await until(async () => {
      if (answers.length === reads(MESSAGE) && answers.at(-1) === 200) return true
      await page.clock.fastForward(8000)
      return false
    }, true)
    await answered()
    await closed()
    const shut = reads(MESSAGE)
    await page.clock.fastForward(60_000)
    await page.waitForTimeout(300)
    expect(reads(MESSAGE)).toBe(shut)
  })

  test('what arrives scrolls into sight at the end; scrolled away, «вниз» counts it', async () => {
    const messages = [long(4), long(3), long(2), long(1)]
    await open('/transactions', { api: talking(...messages) })
    await openPanel()
    await until(() => inSight('m4'), true)
    const answered = (...ids: number[]): VoiceMessage[] => [
      {
        ...long(4),
        replies: ids.map((id) => ({ id, from: 'team' as const, text: `Ответ ${id}`, files: [], at: ago(1) })),
      },
      ...messages.slice(1),
    ]
    api.messages = answered(40)
    await page.clock.fastForward(15_000)
    await row('r40').waitFor()
    await until(() => inSight('r40'), true)
    expect(await down().count()).toBe(0)
    await panel().getByRole('status').filter({ hasText: 'Новое сообщение: Ответ 40' }).waitFor({ state: 'attached' })
    await scroller().evaluate((element) => {
      element.scrollTop = 0
    })
    await down().waitFor()
    api.messages = answered(40, 41)
    await page.clock.fastForward(15_000)
    await until(() => down().getAttribute('aria-label'), 'Вниз, новых: 1')
    expect(await scroller().evaluate((element) => element.scrollTop)).toBe(0)
    await down().click()
    await until(() => inSight('r41'), true)
    await down().waitFor({ state: 'detached' })
  })

  test('opens at the first unread reply, again after a shut; only a reply that has been on the screen is marked read', async () => {
    const messages = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((id) => long(id, id === 1 || id === 4))
    await open('/transactions', { api: apiOf({ summary: summaryOf({ unread: 2 }), messages }) })
    await dot('say').waitFor()
    await openPanel()
    await until(() => inSight('r10'), true)
    expect(await textOf(panel().locator('[data-voice-row=unread]'))).toBe('Новые сообщения')
    await until(() => writes(READ).map(({ body }) => body), [{ replies: [10] }])
    await page.waitForTimeout(500)
    expect(writes(READ)).toHaveLength(1)
    await dot('say').waitFor({ state: 'attached' })
    /* The other one has not been seen: the next opening is at it, the first is read already. */
    await closed()
    await openPanel()
    await until(() => inSight('r40'), true)
    expect(await inSight('m9')).toBe(false)
    await until(() => writes(READ).map(({ body }) => body), [{ replies: [10] }, { replies: [40] }])
    await until(() => dot('say').count(), 0)
  })

  test('a letter leads to its message: ?voice= opens the panel there, leaves the address and answers into it', async () => {
    const messages = [long(6), long(5), long(4), long(3), long(2), long(1)]
    await open('/transactions?status=paid&voice=1', { api: talking(...messages) })
    await panel().waitFor()
    await until(() => new URL(page.url()).search, '?status=paid')
    await row('m1').waitFor()
    await still()
    await until(() => inSight('m1'), true)
    expect(await chip().count()).toBe(0)
    await submit('Про это и речь')
    await until(() => posted().map(({ path }) => path), [`${MESSAGE}/1/replies`])
  })

  test.each(['mounted', 'mounted&after', 'kept', 'late', 'middleware'])(
    'a letter to a home page that redirects (%s): the panel opens and stays until a link leads away',
    async (redirect) => {
      await open(`/?voice=new&redirect=${redirect}`, { api: quiet() })
      await page.waitForURL((url) => url.pathname === '/transactions')
      await row('r7').waitFor()
      /* What attaches itself is of the screen that stays. */
      await openAbout()
      await about().getByRole('list', { name: 'Приложится само' }).getByText('Декабрь 2026').waitFor()
      await page.keyboard.press('Escape')
      await about().waitFor({ state: 'detached' })
      await page.waitForTimeout(500)
      expect(await panel().count()).toBe(1)
      expect(new URL(page.url()).searchParams.get('voice')).toBeNull()
      await panel()
        .getByRole('link', { name: /Транзакции: отбор по оплате/u })
        .click()
      await page.waitForURL('**/updates#v2026-12-26-1')
      await panel().waitFor({ state: 'detached' })
    },
  )

  test('openVoice from the portal’s own button: on a message, the focus back to the button, Back closes; without the menu nothing', async () => {
    const messages = [long(6), long(5), long(4), long(3), long(2), long(1)]
    await open('/transactions', { api: talking(...messages) })
    await page.evaluate(() => {
      const app = (document.querySelector('#__nuxt') as unknown as { __vue_app__: App }).__vue_app__
      return (app.config.globalProperties.$router as { push: (to: string) => Promise<unknown> }).push('/orders?own=1')
    })
    const own = page.getByRole('button', { name: 'Своя кнопка' })
    await own.click()
    await row('m1').waitFor()
    await still()
    await until(() => inSight('m1'), true)
    await closed()
    await until(() => own.evaluate((element) => element === document.activeElement), true)
    await own.click()
    await panel().waitFor()
    await page.goBack()
    await panel().waitFor({ state: 'detached' })
    await context.close()
    await open('/transactions?own=&plain', { api: quiet() })
    await page.getByRole('button', { name: 'Своя кнопка' }).click()
    await page.waitForTimeout(500)
    expect(await page.getByRole('dialog').count()).toBe(0)
  })

  test('a sidebar built anew keeps the panel open; one that is gone for a while does not', async () => {
    await open('/transactions', { api: quiet() })
    const call = (action: 'rebuild' | 'remove') =>
      page.evaluate((key) => {
        ;(globalThis as unknown as Record<string, () => void>)[key]!()
      }, action)
    await openPanel()
    await field().fill('Начал писать')
    await call('rebuild')
    await page.waitForTimeout(500)
    expect(await field().inputValue()).toBe('Начал писать')
    await closed()
    await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-voice-line')), 'say')
    await call('rebuild')
    await page.waitForTimeout(500)
    expect(await panel().count()).toBe(0)

    await openPanel()
    await call('remove')
    await panel().waitFor({ state: 'detached' })
    /* The while itself: a menu that comes back in the same breath would keep the panel. */
    await page.waitForTimeout(200)
    await call('rebuild')
    await page.locator('[data-voice-line=say]').waitFor()
    await page.waitForTimeout(500)
    expect(await panel().count()).toBe(0)
  })

  test.each([
    ['the release set to nothing: the build', false, /^Версия [\w-]+, (?:Chrome|Safari) \d+$/u],
    ['neither a release nor a build: the browser', true, /^Версия (?:Chrome|Safari) \d+$/u],
  ])('the version line, %s', async (_case, isBuildless, expected) => {
    await open('/transactions', {
      api: quiet(),
      rewrite: (html) => {
        const empty = html.replace('public:{', 'public:{sentry:{release:""},')
        return isBuildless ? empty.replace(/buildId:"[^"]*"/u, 'buildId:""') : empty
      },
    })
    await openPanel()
    await openAbout()
    const version = attached().filter({ hasText: 'Версия' })
    expect((await version.innerText()).replaceAll(/\s+/gu, ' ').trim()).toMatch(expected)
  })

  test('an «enter as» visit: words why nothing is sent, the feed read only, the dots shown, nothing marked', async () => {
    await open('/transactions', { api: apiOf({ summary: summaryOf({ isVisit: true }) }) })
    await dot('news').waitFor()
    await openCard()
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await line('say').click()
    await panel().getByRole('note').filter({ hasText: OWN_VISIT }).waitFor()
    await until(() => bubbles().count(), 3)
    expect(await panel().getByRole('textbox').count()).toBe(0)
    expect(await panel().locator('input[type=file]').count()).toBe(0)
    expect(
      await panel()
        .getByRole('button', { name: /^(?:Отправить|Голосом|Приложить файлы|Ответить)$/u })
        .count(),
    ).toBe(0)
    await page.waitForTimeout(500)
    expect(api.writes).toEqual([])
    expect(await dot('news').count()).toBe(1)
    expect(await dot('say').count()).toBe(1)
  })

  test('collapsed: the icons stand on the common line, the words are in tooltips, the dots stay', async () => {
    await open()
    await dot('news').waitFor()
    await collapse()
    const offsets = await sidebar().evaluate((element) => {
      const { left } = element.getBoundingClientRect()
      return [...element.querySelectorAll('svg, .iconify')]
        .map((icon) => icon.getBoundingClientRect())
        .filter(({ width }) => width > 0)
        .map(({ x, width }) => Math.abs(x + width / 2 - left - element.clientWidth / 2))
    })
    expect(offsets.length).toBeGreaterThanOrEqual(8)
    expect(offsets.filter((offset) => offset > 0.6)).toEqual([])
    for (const kind of ['news', 'say'] as const) {
      const [mark, own] = await Promise.all([box(dot(kind)), box(line(kind))])
      expect(mark.left).toBeGreaterThanOrEqual(own.left)
      expect(mark.right).toBeLessThanOrEqual(own.right)
      expect(own.width).toBeLessThanOrEqual(32)
    }
    expect(await line('news').innerText()).toBe('')
    await line('news').hover()
    await page.getByRole('tooltip', { name: 'Что нового' }).waitFor()
    await openCard()
    expect((await box(card())).left).toBeGreaterThanOrEqual((await box(sidebar())).right)
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    /* The focus is back on the first line with its tooltip; a mouse comes to the second one from elsewhere. */
    await page.mouse.move(700, 300)
    await line('say').hover()
    await page.getByRole('tooltip', { name: 'Чат с поддержкой' }).waitFor()
  })

  test('words the sidebar is too narrow for are whole in a tooltip, and only then', async () => {
    await open('/transactions', { api: quiet() })
    await line('say').hover()
    await page.waitForTimeout(1000)
    expect(await page.getByRole('tooltip').count()).toBe(0)
    await page.mouse.move(700, 300)
    await page.setViewportSize({ width: 1024, height: 800 })
    await until(async () => (await box(sidebar())).width < 220, true)
    /* A wider font, as a longer name of the portal's own. */
    await page.addStyleTag({ content: '[data-voice-words] { letter-spacing: 4px }' })
    await line('say').hover()
    await page.getByRole('tooltip', { name: 'Чат с поддержкой' }).waitFor()
  })

  /* What a portal with `watchSession` has said to the person. */
  const notes = () => page.evaluate(() => (window as unknown as { notes: string[] }).notes)

  test('a write nobody asked for fails in silence: the news seen, a reply read, an announcement claimed', async () => {
    const announcement = { ...NEWS[0]!, id: 3, html: '<p>Отбор по статусу.</p>' }
    const background = [SEEN, READ, '/api/voice/announcements/3/shown']
    const refusing = apiOf({ summary: summaryOf({ announcement }) })
    refusing.fault = (method, path) => (method === 'POST' && background.includes(path) ? 'gateway' : undefined)
    await open('/transactions?watch&announce', { api: refusing })
    const after: Record<string, string[]> = {}
    const settle = async (path: string): Promise<void> => {
      await until(() => writes(path).length > 0, true)
      /* The watcher waits 300 ms for the words of the failed action before it speaks. */
      await page.waitForTimeout(700)
      after[path] = await notes()
    }
    await settle(background[2]!)
    await openCard()
    await page.keyboard.press('Escape')
    await settle(SEEN)
    await openPanel()
    await settle(READ)
    expect(after).toEqual({ [background[2]!]: [], [SEEN]: [], [READ]: [] })
    /* Tried again at the next opening: the mark was taken back. */
    await closed()
    await openCard()
    await page.keyboard.press('Escape')
    await until(() => writes(SEEN).length, 2)
  })

  test('a session that is gone still leads where it did, whichever write met it', async () => {
    const signedOut = quiet()
    signedOut.fault = (method, path) => (method === 'POST' && path === SEEN ? 'unauthorized' : undefined)
    await open('/transactions?watch', { api: signedOut })
    await dot('news').waitFor()
    await openCard()
    await page.keyboard.press('Escape')
    await until(notes, ['ended'])
  })

  test('a live signal of the portal brings the dot', async () => {
    await open('/transactions', { api: quiet() })
    await until(() => api.reads.includes('/api/voice'), true)
    await line('say').waitFor()
    expect(await dot('say').count()).toBe(0)
    api.summary = summaryOf({ unread: 1 })
    await page.evaluate(() => (window as unknown as { signal: () => Promise<void> }).signal())
    await dot('say').waitFor()
  })

  test('a summary brought with the first read: the menu asks nothing of its own', async () => {
    await open('/transactions', { seed: summaryOf() })
    await dot('news').waitFor()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(500)
    expect(api.reads).toEqual([])
  })

  test('the card and the panel are not asked for before they are wanted', async () => {
    const isLoaded = async (words: string): Promise<boolean> =>
      (await Promise.all(scripts)).some((text) => text.includes(words))
    await open()
    await dot('news').waitFor()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(500)
    expect(await isLoaded('Что нового')).toBe(true)
    expect(await isLoaded('Пока новостей нет')).toBe(false)
    expect(await isLoaded('Что мешает или чего')).toBe(false)
    await openCard()
    expect(await isLoaded('Пока новостей нет')).toBe(true)
    expect(await isLoaded('Что мешает или чего')).toBe(false)
    await page.keyboard.press('Escape')
    await openPanel()
    expect(await isLoaded('Что мешает или чего')).toBe(true)
  })

  test('one line stands above the two of the menu, in the drawer of a phone too', async () => {
    const lineOf = (): Promise<string> =>
      page
        .locator('[data-nuxt-stack-voice]:visible')
        .first()
        .evaluate((element) => getComputedStyle(element).borderTopWidth)
    await open('/transactions', { api: quiet() })
    expect(await lineOf()).toBe('1px')
    await context.close()
    await open('/transactions', { api: quiet(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.locator('[data-slot=toggle]:visible').first().click()
    await page.getByRole('dialog').first().waitFor()
    expect(await lineOf()).toBe('0px')
  })

  test('openVoice from the drawer of a phone: the panel is over the drawer', async () => {
    await open('/transactions?own=', {
      api: quiet(),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    /* A panel opened once keeps its place in the page: a drawer opened later lies over it. */
    await page.getByRole('button', { name: 'Своя кнопка' }).click()
    await panel().waitFor()
    await closed()
    await page.locator('[data-slot=toggle]:visible').first().click()
    await page.getByRole('dialog').first().getByRole('button', { name: 'Кнопка в меню' }).click()
    await panel().waitFor()
    await still()
    const top = () =>
      page.evaluate(
        () => document.elementFromPoint(195, 300)?.closest('[role=dialog]')?.querySelector('textarea') != null,
      )
    await until(top, true)
  })

  test('«Все обновления» in the drawer of a phone, on the feed itself: the drawer goes, the feed is in sight', async () => {
    await open('/updates', { api: apiOf(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.locator('[data-slot=toggle]:visible').first().click()
    await line('news', page.getByRole('dialog').first()).click()
    await card()
      .getByRole('link', { name: /Все обновления/u })
      .click()
    await page.getByRole('dialog').first().waitFor({ state: 'detached' })
    await page.waitForTimeout(300)
    expect(await page.getByRole('dialog').count()).toBe(0)
  })

  /* The menu of the drawer goes with the drawer, and the panel opened in it would go too. */
  test.each(['Закрыть меню и сказать', 'Уйти и сказать'])(
    'openVoice while the drawer of a phone closes (%s): the panel stays',
    async (button) => {
      await open('/transactions?own=', {
        api: quiet(),
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      })
      const lines = page.locator('[data-voice-line=say]')
      await page.locator('[data-slot=toggle]:visible').first().click()
      await until(() => lines.count(), 2)
      await still()
      await page.getByRole('dialog').first().getByRole('button', { name: button }).click()
      await panel().evaluate((element) => element.setAttribute('data-first', ''))
      await until(() => lines.count(), 1)
      await page.waitForTimeout(500)
      expect(await page.getByRole('dialog').count()).toBe(1)
      /* A drawer that is closing already is not asked at all: the panel does not slide in twice. */
      if (button === 'Закрыть меню и сказать') expect(await page.locator('[role=dialog][data-first]').count()).toBe(1)
      await panel().getByRole('textbox').first().click({ trial: true, timeout: 5000 })
      await closed()
    },
  )

  test.each(['/', '/transactions'])(
    'a news entry that invites to write (`?voice=new`), from the drawer of a phone on %s: the panel stays',
    async (from) => {
      const invitation = { ...NEWS[0]!, to: '/?voice=new', try: 'Написать нам' }
      await open(from, {
        api: apiOf({ summary: summaryOf({ news: [invitation] }) }),
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      })
      await page.locator('[data-slot=toggle]:visible').first().click()
      await line('news', page.getByRole('dialog').first()).click()
      await card().getByRole('link', { name: invitation.title }).click()
      await until(() => page.locator('[data-voice-line=say]').count(), 1)
      await page.waitForTimeout(500)
      expect(await page.getByRole('dialog').count()).toBe(1)
      await panel().getByRole('textbox').first().click({ trial: true, timeout: 5000 })
      expect(new URL(page.url()).search).toBe('')
    },
  )

  test.each([1280, 390])(
    'in a header, %d px wide: two icons in a row, the card under them, the panel',
    async (width) => {
      await open('/transactions?bar=', { api: apiOf(), viewport: { width, height: 800 } })
      const header = page.locator('header').first()
      const [news, say] = [line('news', header), line('say', header)]
      await news.locator('[data-voice-dot]').waitFor()
      await say.locator('[data-voice-dot]').waitFor()
      const [first, second, all] = await Promise.all([box(news), box(say), box(header)])
      expect([first.y, first.width]).toEqual([second.y, first.height])
      expect(second.left).toBeGreaterThanOrEqual(first.right)
      expect(all.height).toBe(56)
      expect((await header.innerText()).includes('Что нового')).toBe(false)

      if (width === 1280) {
        await news.hover()
        await page.getByRole('tooltip', { name: 'Что нового' }).waitFor()
      }
      await news.click()
      await card()
        .getByRole('link', { name: /Все обновления/u })
        .waitFor()
      await still()
      const shown = await box(card())
      expect(shown.top).toBeGreaterThanOrEqual(first.bottom)
      expect(shown.left).toBeGreaterThanOrEqual(0)
      expect(shown.right).toBeLessThanOrEqual(width)
      await page.keyboard.press('Escape')
      await card().waitFor({ state: 'detached' })
      await say.click()
      await panel().waitFor()
      await closed()
      await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-voice-line')), 'say')
    },
  )

  test('on a phone: in the menu that opens, the card above the line, the panel over the page', async () => {
    await open('/transactions', {
      api: apiOf(),
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    await page.locator('[data-slot=toggle]:visible').first().click()
    const menu = page.getByRole('dialog').first()
    await line('news', menu).locator('[data-voice-dot]').waitFor()
    await still()
    /* As high as a finger needs, and one does not lie over the other. */
    const [news, say] = [await box(line('news', menu)), await box(line('say', menu))]
    expect([news.height, say.height]).toEqual([40, 40])
    expect(say.top).toBeGreaterThanOrEqual(news.bottom)
    await line('news', menu).click()
    await card()
      .getByRole('link', { name: /Все обновления/u })
      .waitFor()
    await still()
    const [shown, own] = await Promise.all([box(card()), box(line('news', menu))])
    expect(shown.bottom).toBeLessThanOrEqual(own.top)
    expect(shown.left).toBeGreaterThanOrEqual(0)
    expect(shown.right).toBeLessThanOrEqual(390)
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await openPanel(menu)
    const sheet = await box(panel())
    expect([sheet.left, sheet.width]).toEqual([0, 390])
    await field().fill('С телефона не видно сумму')
    await send().tap()
    await until(() => writes(MESSAGE).length, 1)
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test.each(['light', 'dark'] as const)('axe finds nothing, %s', async (colorScheme) => {
    await open('/transactions', { colorScheme })
    await dot('news').waitFor()
    expect(await violations()).toEqual([])
    await openCard()
    expect(await violations()).toEqual([])
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await openPanel()
    await until(() => bubbles().count(), 3)
    await openAbout()
    expect(await violations()).toEqual([])
    await page.keyboard.press('Escape')
    await row('r7').hover()
    await row('r7').getByRole('button', { name: 'Ответить' }).click()
    await field().fill('Проверка')
    expect(await violations()).toEqual([])
    await quoting().getByRole('button', { name: 'Не отвечать на это сообщение' }).click()
    await closed()
    await collapse()
    await openCard()
    expect(await violations()).toEqual([])
  })

  if (name === 'chromium') {
    /* The fixture's plugin calls `seedVoice` and its pages `openVoice`, as a portal does: `?plain` is such a page without the menu. */
    test('what a portal calls on every page does not bring the reading of voice with it', async () => {
      context = await browser.newContext()
      await serveApi(context, apiOf(), fixture.origin)
      /* The first screen only: once idle, the links of the menu fetch the layout with it ahead. */
      const { files } = await measureFirstScreen(await context.newPage(), `${fixture.origin}/transactions?plain`, 'h1')
      const loaded = await Promise.all(
        files.filter(({ kind }) => kind === 'js').map(async ({ url }) => (await fetch(url)).text()),
      )
      expect(loaded.length).toBeGreaterThan(0)
      expect(loaded.filter((text) => text.includes('/api/voice/seen'))).toEqual([])
    })

    test('the first screen gets only the menu itself', async () => {
      const weigh = async (path: string): Promise<number> => {
        await open(path)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(500)
        const sizes = (await Promise.all(scripts)).map((text) => Bun.gzipSync(text).length)
        await context.close()
        return sizes.reduce((sum, size) => sum + size, 0)
      }
      const added = (await weigh('/transactions')) - (await weigh('/transactions?plain'))
      process.stdout.write(`VoiceMenu adds ${added} bytes of gzipped JS to the first screen\n`)
      expect(added).toBeGreaterThan(0)
      expect(added).toBeLessThan(6 * 1024)
      await open()
    })
  }
})
