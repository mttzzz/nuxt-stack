import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { avatarsSchema } from '../../src/avatars/migrate.ts'
import { OWN_VISIT } from '../../src/people/visit.ts'
import { telegramSchema } from '../../src/telegram/link/migrate.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { type BotRequest, type FakeBotApi, json, ok, startBotApi } from '../telegram/fake-bot-api.ts'
import { openStorage, storageEnv } from '../uploads/kit.ts'

/* The whole profile as one portal: a browser per person, a real Better Auth on Postgres, the lane's storage and a fake Bot API. Nothing is
   answered by the test but Telegram. */

setDefaultTimeout(120_000)

const PASSWORD = 'password-123'
const TOKEN = ['1234567890', `AAH${'q7_-'.repeat(8)}`].join(':')
const SECRET = createHmac('sha256', TOKEN).update('nuxt-stack telegram webhook').digest('hex')
const CHAT = 4242
const PERSON = { id: 'anna', name: 'Анна Кравец', phone: '+7 900 000-00-00' }
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0'

let database: TestDatabase
let api: FakeBotApi
let dir: string
let server: RunningServer

async function createTables({ client }: TestDatabase): Promise<void> {
  await client.unsafe(`
    set client_min_messages = warning;
    drop schema if exists nuxt_stack_avatars, nuxt_stack_telegram, nuxt_stack_voice, nuxt_stack_uploads, nuxt_stack_operations cascade;
    drop table if exists "user", session, account, verification, company;
    create table "user" (id text primary key, name text not null, email text not null unique, "emailVerified" boolean not null,
      image text, role text, banned boolean, "banReason" text, "banExpires" timestamptz(3), phone text not null default '',
      "hasReports" boolean not null default true, "createdAt" timestamptz(3) not null, "updatedAt" timestamptz(3) not null);
    create table session (id text primary key, token text not null unique, "userId" text not null, "expiresAt" timestamptz(3) not null,
      "ipAddress" text, "userAgent" text, "impersonatedBy" text, "createdAt" timestamptz(3) not null, "updatedAt" timestamptz(3) not null);
    create table account (id text primary key, "accountId" text not null, "providerId" text not null, "userId" text not null,
      password text, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz(3),
      "refreshTokenExpiresAt" timestamptz(3), scope text, "createdAt" timestamptz(3) not null, "updatedAt" timestamptz(3) not null);
    create table verification (id text primary key, identifier text not null, value text not null, "expiresAt" timestamptz(3) not null,
      "createdAt" timestamptz(3) not null, "updatedAt" timestamptz(3) not null);
    create table company (person text not null, account text not null, name text not null, title text not null);
  `)
  await voiceSchema().run(client, () => {})
  await telegramSchema().run(client, () => {})
  await avatarsSchema().run(client, () => {})
}

/** Every table of the parts and of the portal emptied, and the people back. */
async function reset({ client }: TestDatabase): Promise<void> {
  const tables = await client<{ name: string }[]>`
    select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname like 'nuxt\\_stack%'`
  const names = [...tables.map(({ name }) => name), '"user"', 'session', 'account', 'verification', 'company']
  await client.unsafe(`truncate ${names.join(', ')} restart identity cascade`)
  for (const [id, name, role] of [
    [PERSON.id, PERSON.name, 'user'],
    ['olga', 'Ольга Начальникова', 'admin'],
  ] as const) {
    await client`
      insert into "user" (id, name, email, "emailVerified", role, phone, "hasReports", "createdAt", "updatedAt")
      values (${id}, ${name}, ${`${id}@example.com`}, true, ${role}, ${PERSON.phone}, true, now(), now())`
    await client`
      insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
      values (${id}, ${id}, 'credential', ${id}, ${PASSWORD}, now(), now())`
  }
  await client`
    insert into company (person, account, name, title)
    values ('anna', 'main', 'Основной', 'ООО «Линия»'), ('anna', 'second', 'Второй', 'ИП Кравец')`
}

const botReply = ({ path, body }: BotRequest) => {
  if (!path.endsWith('/sendMessage')) return ok(true)
  const chat = Number((body as { chat_id: string }).chat_id)
  return json(200, { ok: true, result: { message_id: 1, chat: { id: chat, username: 'anna_k', first_name: 'Анна' } } })
}

const sentToTelegram = (): number => api.requests.filter(({ path }) => path.endsWith('/sendMessage')).length

beforeAll(async () => {
  database = await openTestDatabase(161)
  await createTables(database)
  api = startBotApi(botReply)
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/whole'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'better-auth', 'drizzle-orm', 'postgres', 'tailwindcss', 'zod'],
  })
  await buildFixture(dir, {})
  server = await startServer(dir, {
    ...storageEnv,
    /* Without an address in the environment Better Auth takes a production build for one behind `https`, and WebKit drops its cookie. */
    BETTER_AUTH_URL: 'http://127.0.0.1',
    POSTGRES_URL: database.url,
    FAKE_BOT_API: api.origin,
    BOT_TOKEN: TOKEN,
    NUXT_TEST_MODE: '1',
    SENTRY_DISABLED: '1',
  })
}, 900_000)

afterAll(async () => {
  server?.kill('SIGKILL')
  await server?.exited
  api?.stop()
  const storage = openStorage()
  const { objects } = await storage.list({ prefix: 'nuxt-stack/voice/anna/' })
  await storage.deleteMany(objects.map(({ key }) => key))
  await Promise.all([database?.client.end(), dir && removeFixture(dir)])
})

/** The command as the pod has it: one file, the environment of the server. */
async function command(input: string, ...args: string[]): Promise<void> {
  const child = Bun.spawn(['bun', '.output/server/voice.mjs', ...args], {
    cwd: dir,
    env: { ...process.env, ...storageEnv, POSTGRES_URL: database.url },
    stdin: new Blob([input]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [errors, code] = await Promise.all([Bun.readableStreamToText(child.stderr), child.exited])
  expect([code, errors]).toEqual([0, ''])
}

const head = (page: Page): Locator => page.getByRole('region', { name: 'Вы на портале' })
const tile = (page: Page, section: string): Locator => page.locator(`[data-profile-tile="${section}"]`)
const chatTile = (page: Page): Locator => page.locator('[data-profile-item="@chat"]')
const dialog = (page: Page, name: string): Locator => page.getByRole('dialog', { name, exact: true })

async function openSection(page: Page, id: string, title: string): Promise<Locator> {
  await tile(page, id)
    .getByRole('button', { name: `${title}: открыть`, exact: true })
    .click()
  const sheet = dialog(page, title)
  await sheet.waitFor()
  return sheet
}

/** The address of the picture once it is drawn. */
const picture = (image: Locator): Promise<string> =>
  until('the picture is drawn', async () => {
    const drawn = await image.evaluate((element: HTMLImageElement) => (element.naturalWidth > 0 ? element.src : ''), {
      timeout: 1000,
    })
    return drawn || undefined
  }).then((src) => new URL(src).pathname)

async function signIn(context: BrowserContext, who: string): Promise<void> {
  const response = await context.request.post(`${server.origin}/api/auth/sign-in/email`, {
    data: { email: `${who}@example.com`, password: PASSWORD },
    headers: { origin: server.origin },
  })
  expect(response.status()).toBe(200)
}

describe.each(engines)('$name', ({ name: engine, launch }) => {
  let browser: Browser
  const contexts: BrowserContext[] = []
  const noise: string[] = []

  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  beforeEach(async () => {
    await reset(database)
    api.requests.length = 0
  })
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()))
    expect(noise.splice(0)).toEqual([])
  })

  async function newContext(options: BrowserContextOptions = {}): Promise<BrowserContext> {
    const created = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU', ...options })
    created.setDefaultTimeout(15_000)
    contexts.push(created)
    return created
  }

  /* Every error and warning of a page is a failure of the test that opened it; a sign-out answers 401 to what was on the way. */
  async function show(own: BrowserContext, path = '/profile'): Promise<Page> {
    const page = await own.newPage()
    page.on('pageerror', (error) => noise.push(error.message))
    page.on('console', (message) => {
      if (message.type() !== 'error' && message.type() !== 'warning') return
      if (/Failed to load resource/u.test(message.text())) return
      noise.push(message.text())
    })
    await page.goto(server.origin + path)
    return page
  }

  async function open(who: string, path = '/profile', options: BrowserContextOptions = {}): Promise<Page> {
    const own = await newContext(options)
    await signIn(own, who)
    const page = await show(own, path)
    await head(page).waitFor()
    return page
  }

  test('a photo from the camera button is seen in the head, in the sidebar and after a reload, and is taken away', async () => {
    const page = await open(PERSON.id)
    const inHead = head(page).locator('img')
    const inSidebar = page.locator('[data-me] img')
    const chooser = page.waitForEvent('filechooser')
    const file = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 320, height: 240 } })
    await head(page).getByRole('button', { name: 'Загрузить фото' }).click()
    await (await chooser).setFiles({ name: 'me.png', mimeType: 'image/png', buffer: file })
    await dialog(page, 'Ваше фото').getByRole('button', { name: 'Сохранить' }).click()
    const address = await picture(inHead)
    expect(address).toStartWith('/api/avatars/')
    /* The sidebar takes the small copy of the same picture. */
    expect(await picture(inSidebar)).toBe(address.replace('.webp', '-96.webp'))
    const [saved] = await database.client`select image from "user" where id = ${PERSON.id}`
    expect(address).toBe(String(saved!.image))

    await page.reload()
    expect(await picture(inHead)).toBe(address)
    await picture(inSidebar)

    await head(page).getByRole('button', { name: 'Фото: изменить или убрать' }).click()
    await page.getByRole('menuitem', { name: 'Убрать фото' }).click()
    await dialog(page, 'Убрать фото?').getByRole('button', { name: 'Убрать', exact: true }).click()
    await head(page).getByRole('button', { name: 'Загрузить фото' }).waitFor()
    await inHead.waitFor({ state: 'detached' })
    await inSidebar.waitFor({ state: 'detached' })
    await page.reload()
    await head(page).getByRole('button', { name: 'Загрузить фото' }).waitFor()
    expect(await inHead.count()).toBe(0)
  })

  test('the name and the phone are saved in place; a tab that still shows the old name keeps it when it changes the phone', async () => {
    const first = await open(PERSON.id)
    const second = await show(first.context())
    await head(second).waitFor()
    await head(first)
      .getByRole('button', { name: /Изменить имя/u })
      .click()
    await head(first).getByRole('textbox', { name: 'Имя' }).fill('Анна Кравец-Орлова')
    await head(first).getByRole('textbox', { name: 'Имя' }).press('Enter')
    await head(first)
      .getByRole('heading', { name: /Кравец-Орлова/u })
      .waitFor()

    await head(second)
      .getByRole('button', { name: /Изменить: Телефон/u })
      .click()
    await head(second).getByRole('textbox', { name: 'Телефон' }).fill('+7 911 111-11-11')
    await head(second).getByRole('textbox', { name: 'Телефон' }).press('Enter')
    /* The second tab reads its data again after its write: the other tab's name is there too. */
    await head(second)
      .getByRole('heading', { name: /Кравец-Орлова/u })
      .waitFor()

    await first.reload()
    for (const page of [first, second]) {
      await head(page)
        .getByRole('heading', { name: /Кравец-Орлова/u })
        .waitFor()
      await head(page)
        .getByRole('button', { name: /\+7 911 111-11-11/u })
        .waitFor()
    }
    const [row] = await database.client`select name, phone from "user" where id = ${PERSON.id}`
    expect(row).toEqual({ name: 'Анна Кравец-Орлова', phone: '+7 911 111-11-11' })
  })

  test('Telegram: connected by the code, checked, stopped in Telegram and disconnected', async () => {
    const page = await open(PERSON.id)
    await tile(page, 'notify').getByRole('button', { name: 'Подключить', exact: true }).click()
    const window = dialog(page, 'Подключить Telegram')
    await window.getByRole('img', { name: /QR-код/u }).waitFor()
    const link = window.getByRole('link', { name: 'Открыть Telegram на этом компьютере' })
    const start = new URL((await link.getAttribute('href'))!).searchParams.get('start')
    let updateId = 900
    const webhook = async (update: Record<string, unknown>) => {
      const response = await page.context().request.post(`${server.origin}/api/telegram/link/webhook`, {
        data: { update_id: (updateId += 1), ...update },
        headers: { 'x-telegram-bot-api-secret-token': SECRET },
      })
      expect(response.status()).toBe(200)
    }
    const chat = { id: CHAT, type: 'private', username: 'anna_k', first_name: 'Анна' }
    await webhook({ message: { message_id: 1, text: `/start ${start}`, chat } })

    /* Nobody presses anything: the window asks by itself. */
    const connected = dialog(page, 'Telegram подключён')
    await connected.getByText('Подключено: @anna_k').first().waitFor()
    const before = sentToTelegram()
    await connected.getByRole('button', { name: 'Проверить' }).click()
    await until('the trial message', async () => (sentToTelegram() > before ? true : undefined))
    await connected.getByRole('button', { name: 'Готово' }).click()
    await tile(page, 'notify')
      .getByText(/Telegram подключён/u)
      .first()
      .waitFor()

    await webhook({
      my_chat_member: {
        chat,
        from: chat,
        new_chat_member: { status: 'kicked' },
        old_chat_member: { status: 'member' },
      },
    })
    await page.reload()
    await tile(page, 'notify')
      .getByText(/не доставляет сообщени/u)
      .first()
      .waitFor()
    await tile(page, 'notify')
      .getByRole('link', { name: /Открыть Telegram/u })
      .waitFor()

    const sheet = await openSection(page, 'notify', 'Уведомления')
    await sheet.getByRole('button', { name: 'Отключить' }).click()
    await dialog(page, 'Отключить Telegram?').getByRole('button', { name: 'Отключить' }).click()
    await sheet.getByRole('button', { name: 'Подключить' }).waitFor()
    await page.keyboard.press('Escape')
    await tile(page, 'notify').getByRole('button', { name: 'Подключить', exact: true }).waitFor()
    expect(await database.client`select * from nuxt_stack_telegram.links`).toHaveLength(0)
  })

  test('devices: one session is ended from the tile’s section, the others all at once, and they are signed out', async () => {
    const page = await open(PERSON.id, '/profile', { userAgent: WINDOWS })
    const phone = await open(PERSON.id, '/profile', { userAgent: IPHONE })
    const laptop = await open(PERSON.id, '/profile', { userAgent: LINUX })
    await page.reload()
    const sheet = await openSection(page, 'devices', 'Где вы вошли')
    const list = sheet.getByRole('list', { name: 'Устройства' })
    await list.getByText('Safari на iPhone', { exact: true }).waitFor()
    await list.getByRole('button', { name: /^Выйти: Safari на iPhone/u }).click()
    await list.getByText('Safari на iPhone', { exact: true }).waitFor({ state: 'detached' })
    await list.getByText('Firefox на Linux', { exact: true }).waitFor()
    await phone.reload()
    await phone.waitForURL(/\/auth\/signin/u)

    await sheet.getByRole('button', { name: 'Выйти на других устройствах' }).click()
    await dialog(page, 'Выйти на других устройствах?').getByRole('button', { name: 'Выйти' }).click()
    await list.getByText('Firefox на Linux', { exact: true }).waitFor({ state: 'detached' })
    await list.getByText('Chrome на Windows', { exact: true }).waitFor()
    await laptop.reload()
    await laptop.waitForURL(/\/auth\/signin/u)
    /* This one stays: a reload brings back the open section and its one device. */
    await page.reload()
    await list.getByText('Chrome на Windows', { exact: true }).waitFor()
  })

  test('the chat: asked from the tile, answered by the command of the pod, read from the tile', async () => {
    const page = await open(PERSON.id)
    await chatTile(page).getByRole('button', { name: 'Написать разработчикам' }).click()
    /* The panel adds the team's name to its own. */
    const panel = page.getByRole('dialog', { name: 'Чат с разработчиками' })
    await panel.getByRole('textbox').first().fill('Не вижу отчёт за декабрь')
    await panel.getByRole('textbox').first().press('Enter')
    await until('the message is written', async () => {
      const [row] = await database.client`select id from nuxt_stack_voice.messages`
      return row ? true : undefined
    })
    await page.keyboard.press('Escape')
    await chatTile(page).getByText('Не вижу отчёт за декабрь').waitFor()

    await command('Отчёт появится завтра.\n', 'answer', '1')
    await page.reload()
    await chatTile(page).getByText('Отчёт появится завтра.').waitFor()
    await chatTile(page).getByText('1 новое', { exact: true }).waitFor()
    await chatTile(page).getByRole('button', { name: 'Чат с разработчиками: открыть, новых: 1' }).click()
    await panel.getByText('Отчёт появится завтра.').waitFor()
    await until('the answer is read', async () => {
      const [row] = await database.client`select read_at from nuxt_stack_voice.replies`
      return row?.read_at ? true : undefined
    })
    await page.keyboard.press('Escape')
    await chatTile(page).getByText('1 новое', { exact: true }).waitFor({ state: 'detached' })
    await chatTile(page).getByRole('button', { name: 'Чат с разработчиками: открыть', exact: true }).waitFor()
  })

  test('an «enter as» visit: everything is read, nothing is changed, and the server refuses every write', async () => {
    /* The person's own session: the visit must not end it. */
    await signIn(await newContext(), PERSON.id)
    const own = await newContext()
    await signIn(own, 'olga')
    const impersonated = await own.request.post(`${server.origin}/api/auth/admin/impersonate-user`, {
      data: { userId: PERSON.id },
      headers: { origin: server.origin },
    })
    expect(impersonated.status()).toBe(200)
    const page = await show(own)
    await page.getByText('Вы вошли как этот человек: всё видно, но изменить ничего нельзя').waitFor()
    await head(page).getByRole('heading', { name: PERSON.name }).waitFor()
    await head(page).getByText(PERSON.phone).waitFor()
    await chatTile(page)
      .getByText(/Есть вопрос/u)
      .waitFor()
    expect(await head(page).getByRole('button').count()).toBe(0)

    const notify = await openSection(page, 'notify', 'Уведомления')
    await notify.getByText('Telegram не подключён').first().waitFor()
    await notify.getByRole('link', { name: /Что мы присылали/u }).waitFor()
    expect(await notify.getByRole('switch').count()).toBe(0)
    expect(await notify.getByRole('button', { name: 'Подключить' }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await notify.waitFor({ state: 'detached' })
    const devices = await openSection(page, 'devices', 'Где вы вошли')
    await devices.getByRole('list', { name: 'Устройства' }).waitFor()
    expect(await devices.getByRole('button', { name: /^Выйти/u }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await devices.waitFor({ state: 'detached' })
    const company = await openSection(page, 'company', 'Компания')
    await company.getByText('ООО «Линия»').waitFor()
    expect(await company.getByRole('button', { name: /Изменить/u }).count()).toBe(0)

    const [ownSession] =
      await database.client`select id from session where "userId" = ${PERSON.id} and "impersonatedBy" is null`
    const writes: [method: string, path: string, data?: unknown][] = [
      ['PATCH', '/api/me', { name: 'Чужое имя' }],
      ['PATCH', '/api/accounts/main', { title: 'Чужое' }],
      ['DELETE', '/api/profile/sessions'],
      ['DELETE', `/api/profile/sessions/${String(ownSession!.id)}`],
      ['PUT', '/api/avatars/mine', Buffer.from('not looked at')],
      ['DELETE', '/api/avatars/mine'],
      ['POST', '/api/telegram/link/invite'],
      ['POST', '/api/telegram/link/trial'],
      ['DELETE', '/api/telegram/link'],
      ['POST', '/api/voice/messages', { id: crypto.randomUUID(), text: 'Чужое', page: 'Профиль', path: '/profile' }],
      ['POST', '/api/voice/messages/1/replies', { id: crypto.randomUUID(), text: 'Чужое' }],
      ['POST', '/api/voice/files', { name: 'a.csv', type: 'text/csv', size: 1 }],
      ['PUT', '/api/voice/relay', Buffer.from('not looked at')],
    ]
    for (const [method, path, data] of writes) {
      const response = await own.request.fetch(server.origin + path, {
        method,
        ...(data !== undefined && { data }),
        headers: { origin: server.origin },
      })
      const { message } = (await response.json()) as { message?: string }
      expect([method, path, response.status(), message]).toEqual([method, path, 403, OWN_VISIT])
    }
    /* The marks of what was read are not refused: they leave no trace. */
    await own.request.post(`${server.origin}/api/voice/seen`, {
      data: { version: '2026.12.27-1' },
      headers: { origin: server.origin },
    })
    expect(await database.client`select * from nuxt_stack_voice.seen`).toHaveLength(0)
    const [row] = await database.client`select name, image from "user" where id = ${PERSON.id}`
    expect(row).toEqual({ name: PERSON.name, image: null })
    expect(await database.client`select id from session where "userId" = ${PERSON.id}`).toHaveLength(2)
  })

  test('a link from a letter brings a guest through the sign-in to the row itself', async () => {
    const own = await newContext({ viewport: { width: 1280, height: 420 } })
    const page = await show(own, '/profile?section=notify&row=telegram')
    await page.waitForURL(/\/auth\/signin\?redirect=/u)
    await page.getByRole('textbox', { name: 'Почта' }).fill(`${PERSON.id}@example.com`)
    await page.getByRole('textbox', { name: 'Пароль' }).fill(PASSWORD)
    await page.getByRole('button', { name: 'Войти' }).click()
    await page.waitForURL((url) => url.pathname === '/profile' && url.searchParams.get('row') === 'telegram')
    const row = dialog(page, 'Уведомления').locator('[data-row="telegram"]')
    await row.getByRole('button', { name: 'Подключить' }).waitFor()
    await until('the row is lit', async () =>
      (await row.getAttribute('class'))?.includes('bg-primary/8') ? true : undefined,
    )
    await until('the row is in sight', async () => {
      const box = await row.boundingBox()
      return box && box.y >= 0 && box.y + box.height <= 420 ? true : undefined
    })
    await page.keyboard.press('Escape')
    await dialog(page, 'Уведомления').waitFor({ state: 'detached' })
    expect(new URL(page.url()).pathname).toBe('/profile')
    expect(new URL(page.url()).search).toBe('')
  })

  test('a field half typed for one account does not stay for the other', async () => {
    const page = await open(PERSON.id)
    const sheet = await openSection(page, 'company', 'Компания')
    await sheet.getByRole('button', { name: 'Изменить: Название' }).click()
    await sheet.getByRole('textbox', { name: 'Название' }).fill('Черновик')
    await sheet.getByRole('tab', { name: 'Второй' }).click()
    await sheet.getByText('ИП Кравец').waitFor()
    expect(await sheet.getByRole('textbox').count()).toBe(0)
    await sheet.getByRole('tab', { name: 'Основной' }).click()
    await sheet.getByText('ООО «Линия»').waitFor()
    expect(await sheet.getByRole('textbox').count()).toBe(0)
    await sheet.getByRole('button', { name: 'Изменить: Название' }).click()
    expect(await sheet.getByRole('textbox', { name: 'Название' }).inputValue()).toBe('ООО «Линия»')
  })

  test('a page the server renders shows the person at once, hydrates without a mismatch and does not jump', async () => {
    const own = await newContext()
    await signIn(own, PERSON.id)
    const html = await (await own.request.get(`${server.origin}/rendered`)).text()
    expect(html).toContain(PERSON.name)
    expect(html).toContain('Где вы вошли')
    await own.addInitScript(`
      globalThis.shift = 0
      if (PerformanceObserver.supportedEntryTypes.includes('layout-shift'))
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) globalThis.shift += entry.value
        }).observe({ type: 'layout-shift', buffered: true })
    `)
    /* The state of Telegram is read by the tab and makes its tile higher when it comes: not a matter of the rendering. */
    const measured = Promise.withResolvers<void>()
    await own.route('**/api/telegram/link', async (route) => {
      await measured.promise
      await route.continue()
    })
    const page = await show(own, '/rendered')
    await page.locator('[data-profile-item="notify"].absolute').waitFor()
    await page.locator('[data-profile-chat]').getByRole('button').first().waitFor()
    await page.waitForTimeout(500)
    if (engine === 'chromium') expect(await page.evaluate('globalThis.shift')).toBeLessThan(0.001)
    measured.resolve()
    /* The page is alive: a press opens a section. */
    await openSection(page, 'devices', 'Где вы вошли')
  })

  test('on a phone a finger drags the drawer shut, and the focus goes back to its tile', async () => {
    const page = await open(PERSON.id, '/profile', {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      ...(engine === 'chromium' && { isMobile: true }),
    })
    const sheet = await openSection(page, 'notify', 'Уведомления')
    /* Vaul takes no drag while the drawer is still coming. */
    await page.waitForTimeout(700)
    const box = (await sheet.boundingBox())!
    const x = box.x + box.width / 2
    const from = box.y + 40
    let send: (type: 'start' | 'move' | 'end', y: number) => Promise<unknown>
    if (engine === 'chromium') {
      const session = await page.context().newCDPSession(page)
      const TYPES = { start: 'touchStart', move: 'touchMove', end: 'touchEnd' } as const
      send = (type, y) =>
        session.send('Input.dispatchTouchEvent', { type: TYPES[type], touchPoints: type === 'end' ? [] : [{ x, y }] })
    } else {
      /* This engine sends no touches: vaul hears pointer events of any kind. */
      send = async (type, y) => {
        await page.mouse.move(x, y)
        if (type === 'start') await page.mouse.down()
        if (type === 'end') await page.mouse.up()
      }
    }
    const drag = async (distance: number, pause: number) => {
      await send('start', from)
      for (let step = 1; step <= 12; step++) {
        await send('move', from + (distance * step) / 12)
        if (pause > 0) await page.waitForTimeout(pause)
      }
      await send('end', from + distance)
    }
    /* A short slow pull is not a wish to close: the drawer springs back. */
    await drag(40, 80)
    await page.waitForTimeout(700)
    expect(await sheet.isVisible()).toBe(true)
    expect(new URL(page.url()).search).toBe('?section=notify')
    await drag(box.height * 0.8, 0)
    await sheet.waitFor({ state: 'detached' })
    expect(new URL(page.url()).search).toBe('')
    const opener = tile(page, 'notify').getByRole('button', { name: 'Уведомления: открыть' })
    await until('the focus is back', async () =>
      (await opener.evaluate((element) => element === document.activeElement)) ? true : undefined,
    )
  })
})
