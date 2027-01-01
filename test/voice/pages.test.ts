import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { axeCode, call, prepare } from '../../src/test/inspect/page.ts'
import { newsAnchor } from '../../src/voice/client.ts'
import type { NewsEntry } from '../../src/voice/types.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { announcement, answerVoice, stand, type VoiceStand } from './pages-api.ts'
import { feed } from './pages-samples.ts'

/* The page parts of `/voice` in a production build of a portal, with the API answered in the browser from typed samples. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string
/* The files of the build that hold the announcement window, and those with the calls of the pages: none of them belongs to the first screen
   of a portal that announces. */
let windowFiles: string[]
let callFiles: string[]

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/pages'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'drizzle-orm', 'postgres', 'tailwindcss', 'zod'],
  })
  await buildFixture(dir, {})
  const assets = join(dir, '.output/public/_nuxt')
  const names = (await readdir(assets)).filter((name) => name.endsWith('.js'))
  const texts = await Promise.all(names.map((name) => Bun.file(join(assets, name)).text()))
  windowFiles = names.filter((_, index) =>
    /Что нового ·|\\u0427\\u0442\\u043e \\u043d\\u043e\\u0432\\u043e\\u0433\\u043e \\xb7/u.test(texts[index]!),
  )
  callFiles = names.filter((_, index) => texts[index]!.includes('/api/voice/inbox'))
  server = spawnServer(dir, { NUXT_TEST_MODE: '1' })
  origin = await listeningUrl(server)
})

afterAll(async () => {
  server.kill()
  await server.exited
  await removeFixture(dir)
})

const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 800 } }
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }

/* An entry of the feed that only an administrator's page has. */
const HIDDEN: NewsEntry = {
  version: '2026.12.27-1',
  date: '2026-12-27',
  title: 'Настройки портала переехали',
  line: 'Их видит только администратор.',
  html: '<p>Их видит только администратор.</p>',
  to: '/admin/settings',
}

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let state: VoiceStand
  let errors: string[]

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await context.close()
    expect(errors).toEqual([])
  })

  async function open(
    path: string,
    changes: Partial<VoiceStand> = {},
    options: BrowserContextOptions = DESK,
    before?: (context: BrowserContext) => Promise<void>,
  ): Promise<void> {
    context = await browser.newContext({
      locale: 'ru-RU',
      timezoneId: 'Europe/Minsk',
      colorScheme: 'light',
      ...options,
    })
    state = stand(changes)
    errors = []
    await answerVoice(context, state)
    await before?.(context)
    page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}${path}`)
  }

  const asked = (start: string): string[] => state.asked.filter((line) => line.startsWith(start))
  const articles = (): Locator => page.locator('[data-voice-feed] article')
  const item = (id: number): Locator => page.locator(`[data-voice-inbox-item="${String(id)}"]`)
  const dialog = (): Locator => page.getByRole('dialog')
  const tab = (name: string): Locator => page.getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
  const query = (): Record<string, string> => Object.fromEntries(new URL(page.url()).searchParams)

  async function until(read: () => unknown, expected: unknown): Promise<void> {
    for (let attempt = 0; attempt < 100 && !Bun.deepEquals(await read(), expected); attempt += 1)
      await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }

  /* What the inspection of the package and axe find on the screen as it stands. */
  async function findings(): Promise<string[]> {
    await prepare(page)
    await call(page, 'finishAnimations')
    const measured = await call(page, 'measure', 'open')
    await page.evaluate((await axeCode())!)
    /* Inside a fixed shell axe says nothing about what is below the window, so for it the window grows to the page. */
    const size = page.viewportSize()!
    const height = await call(page, 'fullHeight')
    const grows = height > size.height && (await dialog().count()) === 0
    if (grows) await page.setViewportSize({ width: size.width, height })
    const checked = await call(page, 'axe')
    if (grows) await page.setViewportSize(size)
    return [...measured, ...checked].map(({ rule, where, what }) => `${rule}: ${where} — ${what}`)
  }

  describe('the feed', () => {
    test('twenty entries, the newest marked seen a second later, further ones as the end comes near and nothing moves', async () => {
      await open('/updates')
      await articles().first().waitFor()
      const shownAt = Date.now()
      expect(await articles().count()).toBe(20)
      expect(asked('POST /api/voice/seen')).toEqual([])
      await until(() => asked('POST /api/voice/seen'), ['POST /api/voice/seen {"version":"2026.12.26-9"}'])
      expect(Date.now() - shownAt).toBeGreaterThan(700)

      const last = articles().nth(19)
      await last.scrollIntoViewIfNeeded()
      const top = async (): Promise<number> => Math.round((await last.boundingBox())!.y)
      const before = await top()
      await until(async () => (await articles().count()) >= 40, true)
      expect(await top()).toBe(before)
      expect(asked('GET /api/voice/news')[1]).toContain('before=')
      /* Every version once: the pages continue each other. */
      const ids = await articles().evaluateAll((all) => all.map((element) => element.id))
      expect(new Set(ids).size).toBe(ids.length)
    })

    test('an entry whose page is not in the menu is neither shown nor marked seen', async () => {
      await open('/updates', { news: [HIDDEN, ...feed(30)], summary: { seen: '2026.12.24-1' } })
      await articles().first().waitFor()
      expect(await page.getByText(HIDDEN.title).count()).toBe(0)
      await until(() => asked('POST /api/voice/seen'), ['POST /api/voice/seen {"version":"2026.12.26-9"}'])
    })

    test('an address opens one entry that is on a later page, in either form, and says when there is none', async () => {
      const entries = feed()
      const old = entries[150]!
      await open(`/updates#${newsAnchor(old.version)}`)
      const found = page.locator(`#${newsAnchor(old.version)}`)
      await until(
        async () => (await found.count()) === 1 && (await found.evaluate((one) => one === document.activeElement)),
        true,
      )
      const box = (await found.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeLessThan(200)
      expect(asked('GET /api/voice/news')).toHaveLength(8)
      await context.close()

      const other = entries[45]!
      await open(`/updates#${other.version}`)
      await until(
        async () =>
          (await page.locator(`#${newsAnchor(other.version)}`).count()) === 1 &&
          (await page.locator(':focus').getAttribute('id')),
        newsAnchor(other.version),
      )
      await context.close()

      await open('/updates#v2020-01-01-1', { news: feed(50) })
      await page.getByText('Этой записи нет в ленте').waitFor()
      expect(await articles().count()).toBe(50)
    })

    test('a link in the text goes through the router, an outside one opens a new tab', async () => {
      await open('/updates')
      await articles().first().waitFor()
      const outside = page.getByRole('link', { name: 'в справке' })
      expect(await outside.getAttribute('target')).toBe('_blank')
      expect(await outside.getAttribute('rel')).toContain('noopener')
      await page.evaluate(() => Reflect.set(window, 'sameDocument', true))
      await page.getByRole('link', { name: 'Открыть браузер' }).first().click()
      await page.getByTestId('page').waitFor()
      expect(new URL(page.url()).pathname).toBe('/browser')
      expect(await page.evaluate(() => Reflect.get(window, 'sameDocument'))).toBe(true)
    })

    test('a refusal is said in place, an outage is left to the strip', async () => {
      await open('/updates', {
        refuse: (_, url) =>
          url.pathname === '/api/voice/news' ? { status: 403, message: 'Лента закрыта' } : undefined,
      })
      await page.getByText('Лента закрыта').waitFor()
      expect(await page.getByText('Не удалось загрузить данные').count()).toBe(0)
      await context.close()

      await open('/updates', { refuse: (_, url) => (url.pathname === '/api/voice/news' ? { status: 500 } : undefined) })
      await page.getByText('Не удалось загрузить данные').waitFor()
      expect(await page.getByText('Не удалось загрузить обновления').count()).toBe(0)
      state.refuse = undefined
      await page.getByRole('button', { name: 'Повторить' }).click()
      await articles().first().waitFor()
    })
  })

  describe('the inbox', () => {
    test('tabs with numbers; the tab and the search live in the address', async () => {
      await open('/inbox')
      await item(8).waitFor()
      expect(await page.getByRole('tab').allInnerTexts()).toEqual([
        'Новые · 1',
        'В работе · 1',
        'Отвечено · 1',
        'Готово · 5',
        'Все · 8',
      ])
      await expect(
        item(8).getByRole('link', { name: 'Открыть то, что было на экране' }).getAttribute('href'),
      ).resolves.toBe('/transactions?period=2026-12')
      await tab('В работе').click()
      await item(7).waitFor()
      expect(query()).toEqual({ state: 'taken' })
      await page.getByRole('searchbox').fill('голос')
      await until(query, { state: 'taken', q: 'голос' })
      await until(() => tab('Все').innerText(), 'Все · 1')
      await page.reload()
      await item(7).waitFor()
      expect(await page.getByRole('searchbox').inputValue()).toBe('голос')
      expect(await tab('В работе').getAttribute('aria-selected')).toBe('true')
      await page.getByRole('searchbox').fill('такого нет нигде')
      await page.getByText('Ничего не нашлось').waitFor()
    })

    test('a reply from another page names it with a link, and what it answers', async () => {
      const inbox = stand().inbox
      const moved = { from: 'person' as const, files: [], at: '2026-12-26T19:00:00.000Z' }
      inbox[0] = {
        ...inbox[0]!,
        replies: [
          { ...moved, id: 81, text: 'А здесь кнопка не нажимается', page: 'Контакты', path: '/contacts?q=1' },
          { ...moved, id: 82, text: 'И тут', quoted: 81, page: 'Чужая', path: '//example.com/steal' },
        ],
      }
      await open('/inbox', { inbox })
      const link = item(8).getByRole('link', { name: 'Контакты' })
      await expect(link.getAttribute('href')).resolves.toBe('/contacts?q=1')
      await item(8).getByText('Чужая').waitFor()
      expect(await item(8).getByRole('link', { name: 'Чужая' }).count()).toBe(0)
      expect(await item(8).getByText('А здесь кнопка не нажимается').count()).toBe(2)
    })

    test('an address that is not inside the portal is not offered', async () => {
      const inbox = stand().inbox
      inbox[0] = { ...inbox[0]!, path: '//example.com/steal' }
      await open('/inbox', { inbox })
      await item(8).waitFor()
      expect(await item(8).getByRole('link', { name: 'Открыть то, что было на экране' }).count()).toBe(0)
    })

    test('a message taken into work stays where it is, and the numbers move', async () => {
      await open('/inbox')
      await item(8).getByRole('button', { name: 'Взять в работу' }).click()
      await item(8).getByText('В работе', { exact: true }).waitFor()
      await until(() => tab('Новые').innerText(), 'Новые · 0')
      expect(await item(8).count()).toBe(1)
      expect(asked('POST /api/voice/inbox/8/take')).toHaveLength(1)
      await tab('Все').click()
      await tab('Новые').click()
      await page.getByText('Новых сообщений нет').waitFor()
    })

    test('a half-written answer survives closing, a reload and a refused send; Ctrl+Enter sends it once', async () => {
      await open('/inbox')
      await item(8).getByRole('button', { name: 'Ответить' }).click()
      const field = item(8).getByRole('textbox', { name: 'Ответ' })
      await field.fill('Добавим отбор на этой неделе')
      await item(8).getByRole('button', { name: 'Свернуть' }).click()
      await page.reload()
      await item(8).getByRole('button', { name: 'Дописать ответ' }).click()
      expect(await field.inputValue()).toBe('Добавим отбор на этой неделе')

      state.refuse = (method, url) =>
        method === 'POST' && url.pathname.endsWith('/answer')
          ? { status: 409, message: 'Сообщение уже закрыто' }
          : undefined
      await field.press('Control+Enter')
      await item(8).getByRole('alert').getByText('Сообщение уже закрыто').waitFor()
      expect(await field.inputValue()).toBe('Добавим отбор на этой неделе')
      /* Said in place only: not as a toast of the portal as well. */
      expect(await page.getByText('Сообщение уже закрыто').count()).toBe(1)

      state.refuse = undefined
      await field.press('Control+Enter')
      await item(8).getByText('Добавим отбор на этой неделе').waitFor()
      await until(() => field.count(), 0)
      expect(asked('POST /api/voice/inbox/8/answer')).toHaveLength(2)
      await page.reload()
      await tab('Все').click()
      await item(8).getByRole('button', { name: 'Ответить' }).waitFor()
    })

    test('what another has answered meanwhile is shown before sending', async () => {
      await open('/inbox')
      await item(8).getByRole('button', { name: 'Ответить' }).click()
      await item(8).getByRole('textbox', { name: 'Ответ' }).fill('Мой ответ')
      const message = state.inbox[0]!
      state.inbox[0] = {
        ...message,
        state: 'answered',
        replies: [{ id: 900, from: 'team', text: 'Уже ответил коллега', files: [], at: message.at }],
      }
      await item(8).getByRole('button', { name: 'Отправить' }).click()
      await item(8).getByText('Уже ответил коллега').waitFor()
      await item(8).getByText('в переписке появилось новое').waitFor()
      expect(asked('POST /api/voice/inbox/8/answer')).toEqual([])
      expect(await item(8).getByRole('textbox', { name: 'Ответ' }).inputValue()).toBe('Мой ответ')

      await item(8).getByRole('button', { name: 'Отправить всё равно' }).click()
      await until(() => asked('POST /api/voice/inbox/8/answer').length, 1)
      await item(8).getByText('Мой ответ').waitFor()
    })

    test('done in an update: found by search beyond the first page', async () => {
      const old = feed()[150]!
      await open('/inbox')
      await item(8).getByRole('button', { name: 'Сделано в обновлении…' }).click()
      await dialog().getByRole('searchbox', { name: 'Поиск по обновлениям' }).fill(old.title)
      await dialog().locator(`[data-voice-entry="${old.version}"]`).click()
      await until(() => dialog().count(), 0)
      expect(asked('POST /api/voice/inbox/8/done')).toEqual([
        `POST /api/voice/inbox/8/done {"version":"${old.version}"}`,
      ])
      await item(8).getByText('Готово', { exact: true }).waitFor()
      await item(8)
        .getByRole('link', { name: new RegExp(old.title, 'u') })
        .waitFor()
    })

    test('further messages come as the end comes near', async () => {
      const [first] = stand().inbox
      const many = Array.from({ length: 70 }, (_, index) => ({ ...first!, id: 70 - index, files: [] }))
      await open('/inbox', { inbox: many })
      await item(70).waitFor()
      expect(await page.locator('[data-voice-inbox-item]').count()).toBe(30)
      await item(41).scrollIntoViewIfNeeded()
      await item(11).waitFor()
      await item(11).scrollIntoViewIfNeeded()
      await item(1).waitFor()
      expect(
        asked('GET /api/voice/inbox').map((line) => new URL(line.split(' ')[1]!, origin).searchParams.get('before')),
      ).toEqual([null, '41', '11'])
    })

    test('a refused read is said in place, an outage is left to the strip', async () => {
      await open('/inbox', {
        refuse: (_, url) =>
          url.pathname === '/api/voice/inbox' ? { status: 403, message: 'Сообщения видит только команда' } : undefined,
      })
      await page.getByText('Сообщения видит только команда').waitFor()
      expect(await page.getByText('Не удалось загрузить данные').count()).toBe(0)
      await context.close()

      await open('/inbox', { refuse: (_, url) => (url.pathname === '/api/voice/inbox' ? { status: 500 } : undefined) })
      await page.getByText('Не удалось загрузить данные').waitFor()
      expect(await page.getByText('Не удалось загрузить сообщения').count()).toBe(0)
    })

    test('the whole answer from the keyboard', async () => {
      await open('/inbox')
      await item(8).waitFor()
      await tab('Новые').focus()
      await page.keyboard.press('ArrowRight')
      await item(7).waitFor()
      const opener = item(7).getByRole('button', { name: 'Ответить' })
      await opener.focus()
      await page.keyboard.press('Enter')
      await until(() => page.locator(':focus').getAttribute('aria-label'), 'Ответ')
      await page.keyboard.type('Голос виден в шапке')
      await page.keyboard.press('Escape')
      await until(
        () =>
          item(7)
            .getByRole('button', { name: 'Дописать ответ' })
            .evaluate((one) => one === document.activeElement),
        true,
      )
      await page.keyboard.press('Enter')
      await until(() => page.locator(':focus').getAttribute('aria-label'), 'Ответ')
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
      await item(7).getByText('Голос виден в шапке').waitFor()
    })
  })

  describe('the announcement', () => {
    const [, second] = feed()

    test('a second after the first screen, once; its code is not in the first screen', async () => {
      const files: string[] = []
      expect(windowFiles.length).toBeGreaterThan(0)
      expect(callFiles.length).toBeGreaterThan(0)
      await open('/', {}, DESK, async (opened) => {
        opened.on('request', (request) => files.push(new URL(request.url()).pathname.split('/').at(-1)!))
      })
      await page.getByRole('button', { name: 'Открыть своё окно' }).waitFor()
      await page.waitForTimeout(1500)
      expect(files.filter((name) => windowFiles.includes(name) || callFiles.includes(name))).toEqual([])
      await context.close()

      await open('/', { summary: { announcement: announcement(second!) } })
      await page.getByRole('button', { name: 'Открыть своё окно' }).waitFor()
      const readyAt = Date.now()
      await dialog().getByRole('heading', { name: second!.title }).waitFor()
      expect(Date.now() - readyAt).toBeGreaterThan(700)
      const footer = dialog().locator('[data-slot=footer]')
      expect(await footer.locator('a, button').allInnerTexts()).toEqual(['Понятно', second!.try!])
      const groundOf = (name: string): Promise<string> =>
        footer.getByText(name).evaluate((element) => getComputedStyle(element.closest('a, button')!).backgroundColor)
      expect(await groundOf('Понятно')).not.toBe(await groundOf(second!.try!))
      expect(asked('POST /api/voice/announcements/3/shown')).toHaveLength(1)
      await dialog().getByRole('button', { name: 'Понятно' }).click()
      await until(() => dialog().count(), 0)
      await page.waitForTimeout(1500)
      expect(await dialog().count()).toBe(0)
      expect(asked('POST /api/voice/announcements/3/shown')).toHaveLength(1)
    })

    test('never over another dialog: it waits for that one to close', async () => {
      await open('/', { summary: { announcement: announcement(second!) } })
      await page.getByRole('button', { name: 'Открыть своё окно' }).click()
      await dialog().waitFor()
      await page.waitForTimeout(2500)
      expect(asked('POST /api/voice/announcements/3/shown')).toEqual([])
      expect(await dialog().count()).toBe(1)
      await page.keyboard.press('Escape')
      await dialog().getByRole('heading', { name: second!.title }).waitFor()
      expect(asked('POST /api/voice/announcements/3/shown')).toHaveLength(1)
    })

    test('only on a visible tab', async () => {
      await open('/', { summary: { announcement: announcement(second!) } }, DESK, async (opened) => {
        await opened.addInitScript(() => {
          Object.defineProperty(Document.prototype, 'visibilityState', {
            configurable: true,
            get: () => Reflect.get(window, 'shownAs') ?? 'hidden',
          })
        })
      })
      await page.getByRole('button', { name: 'Открыть своё окно' }).waitFor()
      await page.waitForTimeout(2500)
      expect(asked('POST /api/voice/announcements/3/shown')).toEqual([])
      await page.evaluate(() => Reflect.set(window, 'shownAs', 'visible'))
      await dialog().waitFor()
    })

    test('a «no» of the server shows nothing; an entry of a page outside the menu and an «enter as» visit ask nothing', async () => {
      await open('/', { show: false, summary: { announcement: announcement(second!) } })
      await until(() => asked('POST /api/voice/announcements/3/shown').length, 1)
      await page.waitForTimeout(700)
      expect(await dialog().count()).toBe(0)
      await context.close()

      await open('/', { summary: { announcement: announcement(HIDDEN) } })
      await page.waitForTimeout(2500)
      expect(asked('POST')).toEqual([])
      await context.close()

      await open('/', { summary: { announcement: announcement(second!), isVisit: true } })
      await page.waitForTimeout(2500)
      expect(asked('POST')).toEqual([])
    })
  })

  describe('the announcements of an administrator', () => {
    test('an entry is chosen, looked at, launched after a word of warning, and withdrawn', async () => {
      const [first] = feed()
      await open('/announcements')
      await page.locator('[data-voice-launch]').first().waitFor()
      await page.getByRole('button', { name: 'Выбрать обновление' }).click()
      await dialog().locator(`[data-voice-entry="${first!.version}"]`).click()
      await page.getByRole('button', { name: 'Посмотреть окно' }).click()
      await dialog().getByRole('heading', { name: first!.title }).waitFor()
      await dialog().getByText('Очередь видна под полем ввода').waitFor()
      await dialog().getByRole('button', { name: 'Понятно' }).click()
      await until(() => dialog().count(), 0)
      expect(asked('POST')).toEqual([])

      await page.getByRole('button', { name: 'Показать всем' }).click()
      await page.getByText('«Чат и генератор медиа стали понятнее» перестанет показываться').waitFor()
      expect(asked('POST')).toEqual([])
      await page.getByRole('button', { name: 'Да, показать всем' }).click()
      await until(() => page.locator('[data-voice-launch]').count(), 4)
      expect(asked('POST /api/voice/announcements')).toEqual([
        `POST /api/voice/announcements {"version":"${first!.version}"}`,
      ])
      const launched = page.locator('[data-voice-launch="4"]')
      await launched.getByText('Показывается').waitFor()
      await page.locator('[data-voice-launch="3"]').getByText('Заменено').waitFor()

      await launched.getByRole('button', { name: 'Снять' }).click()
      await launched.getByText('Снято').waitFor()
      expect(asked('POST /api/voice/announcements/4/withdraw')).toHaveLength(1)
      expect(await page.getByRole('button', { name: 'Снять' }).count()).toBe(0)
    })

    test('a refused launch is said in place and keeps the choice', async () => {
      await open('/announcements', {
        refuse: (method, url) =>
          method === 'POST' && url.pathname === '/api/voice/announcements'
            ? { status: 409, message: 'Это обновление уже показано' }
            : undefined,
      })
      await page.getByRole('button', { name: 'Выбрать обновление' }).click()
      await dialog().locator('[data-voice-entry]').first().click()
      await page.getByRole('button', { name: 'Показать всем' }).click()
      await page.getByRole('button', { name: 'Да, показать всем' }).click()
      await page.locator('[data-voice-picked]').getByRole('alert').getByText('Это обновление уже показано').waitFor()
      expect(await page.getByText('Это обновление уже показано').count()).toBe(1)
    })
  })

  describe.each([
    ['1280', DESK],
    ['390', PHONE],
  ] as const)('%s', (_, device) => {
    test.each(['light', 'dark'] as const)('%s: the inspection and axe find nothing', async (colorScheme) => {
      const look = { ...device, colorScheme }
      const found: Record<string, string[]> = {}
      const see = async (name: string): Promise<void> => {
        await page.waitForTimeout(400)
        found[name] = await findings()
      }
      await open('/updates', { news: feed(6) }, look)
      await articles().first().waitFor()
      await see('feed')
      await context.close()

      await open('/inbox?state=all', {}, look)
      await item(8).waitFor()
      await see('inbox')
      await item(8).getByRole('button', { name: 'Ответить' }).click()
      await item(8).getByRole('textbox', { name: 'Ответ' }).fill('Добавим на этой неделе')
      await see('answering')
      await item(8).getByRole('button', { name: 'Сделано в обновлении…' }).click()
      await dialog().locator('[data-voice-entry]').first().waitFor()
      await see('picking')
      await context.close()

      await open('/announcements', {}, look)
      await page.locator('[data-voice-launch]').first().waitFor()
      await see('announcements')
      await page.getByRole('button', { name: 'Выбрать обновление' }).click()
      await dialog().locator('[data-voice-entry]').first().click()
      await page.getByRole('button', { name: 'Показать всем' }).click()
      await see('launching')
      await context.close()

      await open('/', { summary: { announcement: announcement(feed()[1]!) } }, look)
      await dialog().waitFor()
      await see('window')

      expect(found).toEqual({
        feed: [],
        inbox: [],
        answering: [],
        picking: [],
        announcements: [],
        launching: [],
        window: [],
      })
    })
  })
})
