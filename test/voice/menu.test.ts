import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import type axeCore from 'axe-core'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'
import type { App } from 'vue'

import { OWN_VISIT } from '../../src/people/visit.ts'
import type { SendBody, VoiceMessage, VoiceSummary } from '../../src/voice/types.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { MESSAGES, NEWS, summaryOf } from './menu.samples.ts'
import { type Api, apiOf, type Fault, type MenuFixture, serveApi, startMenuFixture } from './menu.stand.ts'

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

/* Long enough that only one or two fit in the panel. */
const long = (id: number, hasAnswer = false): VoiceMessage => ({
  ...MESSAGES[1]!,
  id,
  text: `Сообщение ${id}. ${'Подробности о том, что неудобно. '.repeat(14)}`,
  files: [],
  replies: hasAnswer
    ? [{ id: id * 10, from: 'team', text: 'Смотрим.', files: [], at: '2026-12-26T09:00:00.000Z', isUnread: true }]
    : [],
})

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
    await page.goto(`${fixture.origin}${path}`)
    await page.getByRole('heading', { level: 1 }).or(page.getByText('Оплата по счёту 1204')).first().waitFor()
  }

  const sidebar = (): Locator => page.getByTestId('sidebar')
  const line = (kind: 'news' | 'say', inside: Locator = sidebar()): Locator =>
    inside.locator(`[data-voice-line=${kind}]`)
  const dot = (kind: 'news' | 'say'): Locator => line(kind).locator('[data-voice-dot]')
  const card = (): Locator => page.locator('[data-nuxt-stack-voice-card]')
  const panel = (): Locator => page.getByRole('dialog', { name: 'Сказать, что неудобно' })
  const field = (): Locator => panel().getByRole('textbox', { name: 'Что неудобно' })
  const send = (): Locator => panel().getByRole('button', { name: 'Отправить', exact: true })
  const more = (): Locator => panel().getByRole('textbox', { name: /^Дописать к сообщению/u })
  const alert = (words: string): Locator => panel().getByRole('alert').filter({ hasText: words })
  const writes = (path: string) => api.writes.filter((write) => write.path === path)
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
    expect(await line('say').getAttribute('aria-label')).toBe('Сказать, что неудобно: есть ответ')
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

  test('the panel: what attaches itself, a cross takes a line away, Ctrl+Enter sends', async () => {
    await open('/transactions?status=paid')
    await openPanel()
    const attached = panel().getByRole('list', { name: 'Приложится само' }).getByRole('listitem')
    await until(() => attached.count(), 3)
    const lines = (await attached.allInnerTexts()).map((text) => text.replaceAll(/\s+/gu, ' ').trim())
    expect(lines.slice(0, 2)).toEqual(['Период Декабрь 2026', 'Экран 1280×800, светлая тема'])
    expect(lines[2]).toMatch(/^Версия [\w.-]+, (?:Chrome|Safari) \d+$/u)
    await panel().getByRole('button', { name: 'Не прикладывать: Экран' }).click()
    await until(() => attached.count(), 2)
    await field().fill('  Не хватает отбора по оплате  ')
    await field().press('Control+Enter')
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
    await panel().getByRole('status').filter({ hasText: 'Отправлено. Ответ появится здесь же.' }).waitFor()
    const first = panel().getByRole('article').first()
    await until(async () => (await first.innerText()).includes('Не хватает отбора по оплате'), true)
    expect(await first.innerText()).toContain('Отправлено')
  })

  test('the page before, the menu and «Весь портал» can be chosen; the address keeps its query, 500 at most', async () => {
    await open('/orders?filter=new', { api: quiet() })
    await sidebar().getByRole('link', { name: 'Документы' }).click()
    await page.waitForURL('**/documents')
    await openPanel()
    const about = panel().getByRole('combobox', { name: 'О какой странице' })
    expect(await about.innerText()).toBe('Документы')
    await about.click()
    expect(await page.getByRole('option').allInnerTexts()).toEqual([
      'Документы',
      'Заявки',
      'Главная',
      'Транзакции',
      'Весь портал',
    ])
    await page.getByRole('option', { name: 'Заявки' }).click()
    await field().fill('Не видно даты')
    await field().press('Control+Enter')
    await until(() => writes(MESSAGE).length, 1)
    expect(writes(MESSAGE)[0]!.body).toMatchObject({ page: 'Заявки', path: '/orders?filter=new' })
    await page.goto(`${fixture.origin}/documents?q=${'x'.repeat(600)}`)
    await openPanel()
    await field().fill('Долгий поиск')
    await field().press('Control+Enter')
    await until(() => writes(MESSAGE).length, 2)
    expect(writes(MESSAGE)[1]!.body).toMatchObject({ page: 'Документы', path: '/documents' })
  })

  test('by the keyboard alone: from the line of the menu to «Отправить», and the focus comes back', async () => {
    await open('/transactions', { api: quiet() })
    await dot('news').waitFor()
    const focused = () =>
      page.evaluate(() => {
        const element = document.activeElement
        return element?.getAttribute('data-voice-line') ?? element?.textContent?.trim()
      })
    const tabTo = async (what: string): Promise<void> => {
      for (let press = 0; press < 60 && (await focused()) !== what; press += 1) await page.keyboard.press('Tab')
      expect(await focused()).toBe(what)
    }
    await tabTo('say')
    await page.keyboard.press('Enter')
    await field().waitFor()
    await until(() => field().evaluate((element) => element === document.activeElement), true)
    await page.keyboard.type('Не листается список')
    await tabTo('Отправить')
    await page.keyboard.press('Enter')
    await until(() => writes(MESSAGE).length, 1)
    /* The button went dead with the field emptied: the focus is back in the field. */
    await until(() => field().evaluate((element) => element === document.activeElement), true)
    await closed()
    await until(focused, 'say')
  })

  test('a repeated press and a lost answer send once: the same operation key', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    const lost = Promise.withResolvers<Fault>()
    api.fault = (method, path) => (method === 'POST' && path === MESSAGE ? lost.promise : undefined)
    await field().fill('Пропал номер счёта')
    await field().press('Control+Enter')
    await field().press('Control+Enter')
    await send().click({ force: true })
    await page.waitForTimeout(300)
    expect(writes(MESSAGE)).toHaveLength(1)
    lost.resolve('drop')
    await alert('Связь оборвалась. Попробуйте ещё раз: сообщение не уйдёт дважды').waitFor()
    expect(await field().inputValue()).toBe('Пропал номер счёта')
    await closed()
    /* The screen has changed meanwhile: the same words still go as the same message. */
    await page.setViewportSize({ width: 1100, height: 700 })
    api.fault = undefined
    await openPanel()
    await field().press('Control+Enter')
    await until(() => writes(MESSAGE).length, 2)
    const [first, second] = writes(MESSAGE)
    expect(first!.key).toBeString()
    expect(second!.key).toBe(first!.key)
    expect(second!.body).toEqual(first!.body)
    await until(() => field().inputValue(), '')
  })

  test('a 500 on every request and no network: words are said, the text stays', async () => {
    const broken = apiOf()
    broken.fault = () => 'refuse'
    await open('/transactions', { api: broken })
    await line('news').click()
    await card().getByRole('alert').filter({ hasText: 'Не удалось загрузить новости' }).waitFor()
    await card().getByRole('button', { name: 'Повторить' }).waitFor()
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await openPanel()
    await alert('Не удалось загрузить ваши сообщения').waitFor()
    await field().fill('Не открывается акт сверки')
    await field().press('Control+Enter')
    await alert('Не отправилось, попробуйте ещё раз').waitFor()
    expect(await field().inputValue()).toBe('Не открывается акт сверки')
    await context.setOffline(true)
    api.fault = () => 'drop'
    await field().press('Control+Enter')
    await alert('Связь оборвалась').waitFor()
    expect(await field().inputValue()).toBe('Не открывается акт сверки')
    expect(writes(SEEN)).toEqual([])
  })

  test('files: the button, a drop, a screenshot from the clipboard; their keys go with the message', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await panel()
      .locator('[data-voice-composer]')
      .first()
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
    await field().fill('Не сходится сумма')
    await field().press('Control+Enter')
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

  test('the draft outlives closing and a reload, and is the person’s own', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await field().fill('черновик о счетах')
    await more().fill('и ещё о складе')
    await closed()
    await openPanel()
    expect(await field().inputValue()).toBe('черновик о счетах')
    await page.reload()
    await openPanel()
    await until(() => field().inputValue(), 'черновик о счетах')
    await until(() => more().inputValue(), 'и ещё о складе')
    api.summary = summaryOf({ unread: 0, person: 'u2' })
    await page.reload()
    await openPanel()
    await until(() => panel().getByRole('article').count(), 2)
    expect(await field().inputValue()).toBe('')
    expect(await more().inputValue()).toBe('')
  })

  test('«Дописать…» adds to a message; a finished one offers it by a button', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    await until(() => panel().getByRole('article').count(), 2)
    expect(await more().count()).toBe(1)
    await panel().getByRole('button', { name: 'Дописать…' }).click()
    await until(() => more().count(), 2)
    const own = more().last()
    await own.fill('Это на странице остатков')
    await own.press('Control+Enter')
    await until(() => writes(`${MESSAGE}/1/replies`).length, 1)
    expect(writes(`${MESSAGE}/1/replies`)[0]).toMatchObject({
      body: { text: 'Это на странице остатков' },
      key: expect.any(String),
    })
    await panel().getByRole('article').filter({ hasText: 'Это на странице остатков' }).waitFor()
    await until(() => own.inputValue(), '')
  })

  test('only a reply that has been on the screen is marked read', async () => {
    const messages = [long(6, true), long(5), long(4), long(3), long(2), long(1, true)]
    await open('/transactions', { api: apiOf({ summary: summaryOf({ unread: 2 }), messages }) })
    await dot('say').waitFor()
    await openPanel()
    await until(() => writes(READ).map(({ body }) => body), [{ replies: [60] }])
    await page.waitForTimeout(500)
    expect(writes(READ)).toHaveLength(1)
    await dot('say').waitFor({ state: 'attached' })
    await panel().getByRole('article').filter({ hasText: 'Сообщение 1.' }).scrollIntoViewIfNeeded()
    await until(() => writes(READ).map(({ body }) => body), [{ replies: [60] }, { replies: [10] }])
    await until(() => dot('say').count(), 0)
  })

  test('a letter leads to its message: ?voice= opens the panel and leaves the address', async () => {
    const messages = [long(6), long(5), long(4), long(3), long(2), long(1)]
    await open('/transactions?status=paid&voice=1', { api: apiOf({ summary: summaryOf({ unread: 0 }), messages }) })
    await panel().waitFor()
    await until(() => new URL(page.url()).search, '?status=paid')
    const own = panel().locator('[data-voice-message="1"]')
    await own.waitFor()
    await still()
    await until(async () => {
      const { top, bottom } = await box(own)
      return top >= 0 && bottom <= 800
    }, true)
  })

  test.each(['mounted', 'mounted&after', 'kept', 'late', 'middleware'])(
    'a letter to a home page that redirects (%s): the panel opens and stays until a link leads away',
    async (redirect) => {
      await open(`/?voice=2&redirect=${redirect}`, { api: quiet() })
      await page.waitForURL((url) => url.pathname === '/transactions')
      await panel().locator('[data-voice-message="2"]').waitFor()
      /* What attaches itself is of the screen that stays. */
      await panel().getByRole('list', { name: 'Приложится само' }).getByText('Декабрь 2026').waitFor()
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
    await open('/transactions', { api: apiOf({ summary: summaryOf({ unread: 0 }), messages }) })
    await page.evaluate(() => {
      const app = (document.querySelector('#__nuxt') as unknown as { __vue_app__: App }).__vue_app__
      return (app.config.globalProperties.$router as { push: (to: string) => Promise<unknown> }).push('/orders?own=1')
    })
    const own = page.getByRole('button', { name: 'Своя кнопка' })
    await own.click()
    const message = panel().locator('[data-voice-message="1"]')
    await message.waitFor()
    await still()
    await until(async () => {
      const { top, bottom } = await box(message)
      return top >= 0 && bottom <= 800
    }, true)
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
    await panel().getByRole('textbox').first().fill('Начал писать')
    await call('rebuild')
    await page.waitForTimeout(500)
    expect(await panel().getByRole('textbox').first().inputValue()).toBe('Начал писать')
    await closed()
    await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-voice-line')), 'say')
    await call('rebuild')
    await page.waitForTimeout(500)
    expect(await panel().count()).toBe(0)

    await openPanel()
    await call('remove')
    await panel().waitFor({ state: 'detached' })
    await call('rebuild')
    await page.locator('[data-voice-line=say]').waitFor()
    await page.waitForTimeout(500)
    expect(await panel().count()).toBe(0)
  })

  test('each attached line has its icon; the portal’s lines go only with the page on the screen', async () => {
    await open('/transactions', { api: quiet() })
    await openPanel()
    const attached = panel().getByRole('list', { name: 'Приложится само' }).getByRole('listitem')
    const labels = async (): Promise<string[]> =>
      (await attached.allInnerTexts()).map((text) => text.trim().split(/\s+/u)[0]!)
    await until(labels, ['Период', 'Экран', 'Версия'])
    expect(
      await attached.evaluateAll((items) =>
        items.map((item) => item.querySelector(':scope > :is(svg, .iconify)') !== null),
      ),
    ).toEqual([true, true, true])
    const about = panel().getByRole('combobox', { name: 'О какой странице' })
    const choose = async (option: string): Promise<void> => {
      await about.click()
      await page.getByRole('option', { name: option }).click()
    }
    await choose('Заявки')
    await until(labels, ['Экран', 'Версия'])
    await choose('Транзакции')
    await until(labels, ['Период', 'Экран', 'Версия'])
    await choose('Весь портал')
    await until(labels, ['Экран', 'Версия'])
    await field().fill('Неудобно везде')
    await field().press('Control+Enter')
    await until(() => writes(MESSAGE).length, 1)
    expect((writes(MESSAGE)[0]!.body as SendBody).context.map(({ label }) => label)).toEqual(['Экран', 'Версия'])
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
    const version = panel()
      .getByRole('list', { name: 'Приложится само' })
      .getByRole('listitem')
      .filter({ hasText: 'Версия' })
    expect((await version.innerText()).replaceAll(/\s+/gu, ' ').trim()).toMatch(expected)
  })

  test('an «enter as» visit: words why nothing is sent, the dots shown, nothing marked', async () => {
    await open('/transactions', { api: apiOf({ summary: summaryOf({ isVisit: true }) }) })
    await dot('news').waitFor()
    await openCard()
    await page.keyboard.press('Escape')
    await card().waitFor({ state: 'detached' })
    await openPanel()
    await panel().getByRole('note').filter({ hasText: OWN_VISIT }).waitFor()
    await until(() => panel().getByRole('article').count(), 2)
    expect(await field().isDisabled()).toBe(true)
    expect(await send().isDisabled()).toBe(true)
    expect(await more().count()).toBe(0)
    expect(await panel().locator('input[type=file]').count()).toBe(0)
    expect(
      await panel()
        .getByRole('button', { name: /^(?:Файлы|Голосом)$/u })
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
    await page.getByRole('tooltip', { name: 'Сказать, что неудобно' }).waitFor()
  })

  test('words the sidebar is too narrow for are whole in a tooltip, and only then', async () => {
    await open('/transactions', { api: quiet() })
    await line('say').hover()
    await page.waitForTimeout(1000)
    expect(await page.getByRole('tooltip').count()).toBe(0)
    await page.mouse.move(700, 300)
    await page.setViewportSize({ width: 1024, height: 800 })
    await until(async () => (await box(sidebar())).width < 220, true)
    await line('say').hover()
    await page.getByRole('tooltip', { name: 'Сказать, что неудобно' }).waitFor()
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
    expect(await isLoaded('Что мешает или чего не хватает?')).toBe(false)
    await openCard()
    expect(await isLoaded('Пока новостей нет')).toBe(true)
    expect(await isLoaded('Что мешает или чего не хватает?')).toBe(false)
    await page.keyboard.press('Escape')
    await openPanel()
    expect(await isLoaded('Что мешает или чего не хватает?')).toBe(true)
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
    await send().click()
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
    await until(() => panel().getByRole('article').count(), 2)
    await field().fill('Проверка')
    expect(await violations()).toEqual([])
    await closed()
    await collapse()
    await openCard()
    expect(await violations()).toEqual([])
  })

  if (name === 'chromium') {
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
