import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cp } from 'node:fs/promises'
import { join } from 'node:path'

import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture, stylesOf } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { storageEnv, sweepVoice } from '../uploads/kit.ts'
import { openVoiceDatabase, type VoiceTestDatabase } from './server-kit.ts'

/* The menu, the pages and the server as one portal: a browser per person, real Postgres and S3, nothing answered by the test. */

setDefaultTimeout(120_000)

let database: VoiceTestDatabase
let dir: string
let server: RunningServer

const LAYOUT = `<script setup lang="ts">
import VoiceAnnouncement from '@mttzzz/nuxt-stack/voice/announcement'
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

const attach = computed(() => [{ label: 'Период', value: 'Декабрь 2026' }])
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar id="default" collapsible :default-size="22">
      <template #default="{ collapsed }">
        <UNavigationMenu :items="MENU" :collapsed="collapsed" orientation="vertical" />
      </template>
      <template #footer="{ collapsed }"><VoiceMenu :collapsed="collapsed" :pages="MENU" :attach="attach" /></template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header><UDashboardNavbar :title="String($route.meta.title ?? '')" /></template>
      <template #body><slot /></template>
    </UDashboardPanel>
    <VoiceAnnouncement :pages="MENU" />
  </UDashboardGroup>
</template>
`

const news = (version: string, title: string, extra = ''): string =>
  `---\nversion: ${version}\ndate: ${version.slice(0, 10).replaceAll('.', '-')}\ntitle: ${title}\n${extra}---\n\n- ${title}: первый пункт.\n`

beforeAll(async () => {
  database = await openVoiceDatabase(134)
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/pages'),
    project: ['@iconify-json', '@nuxt', '@tanstack', 'drizzle-orm', 'postgres', 'tailwindcss', 'zod'],
  })
  await cp(join(import.meta.dir, 'fixtures/server-app/server'), join(dir, 'server'), { recursive: true })
  await Bun.write(join(dir, 'app/layouts/default.vue'), LAYOUT)
  await Promise.all([
    Bun.write(
      join(dir, 'changelog/2026.12.24-1.md'),
      news('2026.12.24-1', 'Транзакции за месяц', 'to: /transactions\ntry: Открыть транзакции\n'),
    ),
    Bun.write(
      join(dir, 'changelog/2026.12.25-1.md'),
      news('2026.12.25-1', 'Раздел, которого нет в меню', 'to: /secret\n'),
    ),
    Bun.write(
      join(dir, 'changelog/2026.12.26-2.md'),
      news('2026.12.26-2', 'Только для администратора', 'for: admin\n'),
    ),
    /* The first message of every test is number 1. */
    Bun.write(
      join(dir, 'changelog/2026.12.26-9.md'),
      news('2026.12.26-9', 'Отбор по модели', 'to: /transactions\ntry: Попробовать отбор\nanswers: 1\n'),
    ),
  ])
  await buildFixture(dir, {})
}, 600_000)

afterAll(async () => {
  await sweepVoice()
  await Promise.all([database?.close(), dir && removeFixture(dir)])
})

const start = (extra: Record<string, string> = {}): Promise<RunningServer> =>
  startServer(dir, { POSTGRES_URL: database.url, ...storageEnv, ...extra })
/* A pod of the cluster, where the tick goes; without this the server is a test stand. */
const POD = { SENTRY_DISABLED: '0' }

/** Reads until the value is the wanted one. */
const reach = <T>(read: () => Promise<T>, isWanted: (value: T) => boolean): Promise<T> =>
  until(isWanted.toString(), async () => {
    const value = await read()
    return isWanted(value) ? value : undefined
  })

async function stop(running: RunningServer): Promise<void> {
  running.kill('SIGKILL')
  await running.exited
}

test('the styles of the part come with it', async () => {
  expect(await stylesOf(dir)).toContain(String.raw`max-height\:32rem`)
})

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  const contexts: BrowserContext[] = []
  const noise: string[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  beforeEach(async () => {
    await database.reset()
    server = await start()
  })
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()))
    await stop(server)
    expect(noise.splice(0)).toEqual([])
  })

  async function open(who: string, path = '/'): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' })
    contexts.push(context)
    await context.addCookies([{ name: 'user', value: who, url: server.origin }])
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => noise.push(`${who}: ${error.message}`))
    await page.goto(server.origin + path)
    await page.getByRole('button', { name: /^Что нового/u }).waitFor()
    return page
  }
  const newsLine = (page: Page) => page.getByRole('button', { name: /^Что нового/u })
  const sayLine = (page: Page) => page.getByRole('button', { name: /^Чат с поддержкой/u })
  const nameOf = (page: Page, line: 'news' | 'say') =>
    page.locator(`[data-voice-line=${line}]`).getAttribute('aria-label')

  test('the news: a dot until the card was closed, on another device too, and only what the person can open', async () => {
    const page = await open('anna', '/transactions')
    expect(
      await reach(
        () => nameOf(page, 'news'),
        (name) => name?.includes('непрочитанное') === true,
      ),
    ).toContain('есть')
    await newsLine(page).click()
    await page.getByText('Отбор по модели', { exact: true }).waitFor()
    expect(await page.getByText('Раздел, которого нет в меню').count()).toBe(0)
    expect(await page.getByText('Только для администратора').count()).toBe(0)
    await page.keyboard.press('Escape')
    await reach(
      () => database.client`select version from nuxt_stack_voice.seen where person = 'anna'`,
      (rows) => rows[0]?.version === '2026.12.26-9',
    )
    expect(await nameOf(page, 'news')).toBe('Что нового')

    const other = await open('anna')
    await other.waitForLoadState('networkidle')
    expect(await nameOf(other, 'news')).toBe('Что нового')
    const boss = await open('boss')
    await newsLine(boss).click()
    await boss.getByText('Только для администратора', { exact: true }).waitFor()
  })

  test('a message with a picture, the answer, and the news that fulfils it', async () => {
    const anna = await open('anna', '/transactions?month=12')
    await sayLine(anna).click()
    const panel = anna.getByRole('dialog', { name: 'Чат с поддержкой' })
    await panel.getByRole('textbox').first().fill('Не хватает отбора по модели')
    const picture = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    )
    await panel
      .locator('input[type=file]')
      .setInputFiles({ name: 'снимок.png', mimeType: 'image/png', buffer: picture })
    await panel.getByText('1 файл').waitFor()
    await panel.getByRole('button', { name: 'Отправить' }).click()
    await panel.getByText('Отправлено', { exact: true }).first().waitFor()
    const [sent] = await database.client`select * from nuxt_stack_voice.messages`
    expect(sent).toMatchObject({
      person: 'anna',
      text: 'Не хватает отбора по модели',
      page: 'Транзакции',
      path: '/transactions?month=12',
    })
    const [picked] = await database.client`select id from nuxt_stack_voice.files where message_id = 1`
    const address = `${server.origin}/api/voice/files/${String(picked!.id)}`
    expect(sent!.context).toContainEqual(expect.objectContaining({ label: 'Период', value: 'Декабрь 2026' }))

    const boss = await open('boss', '/inbox')
    await boss.getByText('Не хватает отбора по модели').waitFor()
    await boss.getByText('Анна Кравец').waitFor()
    const file = await boss.context().request.get(address)
    expect(file.headers()['content-type']).toBe('image/png')
    const stranger = await open('boris')
    expect((await stranger.context().request.get(address)).status()).toBe(404)
    await boss.getByRole('button', { name: 'Ответить' }).click()
    await boss.getByPlaceholder(/./u).last().fill('Сделаем на этой неделе')
    await boss.keyboard.press('Control+Enter')
    await reach(
      () => database.client`select state from nuxt_stack_voice.messages`,
      ([row]) => row?.state === 'answered',
    )

    await anna.reload()
    await reach(
      () => nameOf(anna, 'say'),
      (name) => name?.includes('есть ответ') === true,
    )
    await sayLine(anna).click()
    await panel.getByText('Сделаем на этой неделе').waitFor()
    await panel.getByText('Команда портала').first().waitFor()
    await reach(
      () => database.client`select read_at from nuxt_stack_voice.replies`,
      ([row]) => row?.read_at !== null,
    )
    await anna.keyboard.press('Escape')
    await reach(
      () => nameOf(anna, 'say'),
      (name) => name === 'Чат с поддержкой',
    )

    /* The version with the entry goes live: a deployed pod fulfils the message by itself. */
    const pod = await start(POD)
    try {
      await reach(
        () => database.client`select state from nuxt_stack_voice.messages`,
        ([row]) => row?.state === 'done',
      )
    } finally {
      await stop(pod)
    }
    await anna.goto(`${server.origin}/?voice=1`)
    await panel.getByText('Готово', { exact: true }).waitFor()
    expect(new URL(anna.url()).search).toBe('')
    await panel.getByRole('link', { name: /Отбор по модели/u }).click()
    await anna.waitForURL(/\/updates#v2026-12-26-9$/u)
    await anna.getByRole('heading', { name: 'Отбор по модели' }).waitFor()
  })

  test('an entry launched as an announcement opens once, for the others', async () => {
    const boss = await open('boss', '/announcements')
    const launched = await boss
      .context()
      .request.post(`${server.origin}/api/voice/announcements`, { data: { version: '2026.12.24-1' } })
    expect(launched.ok()).toBe(true)
    const anna = await open('anna')
    const window = anna.getByRole('dialog', { name: 'Транзакции за месяц' })
    await window.waitFor()
    await window.getByRole('button', { name: 'Понятно' }).click()
    await anna.reload()
    await anna.waitForTimeout(2500)
    expect(await window.count()).toBe(0)
  })
})

/* The microphone of this Chromium is a beep a second; the other engine has none. */
describe('a voice message', () => {
  let browser: Browser
  beforeAll(async () => {
    browser = await chromium.launch({
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    })
    await database.reset()
    server = await start(POD)
  })
  afterAll(async () => {
    await browser.close()
    await stop(server)
  })

  /** The command as the pod has it: one file, the environment of the server. */
  async function command(input: string, ...args: string[]): Promise<string> {
    const child = Bun.spawn(['bun', '.output/server/voice.mjs', ...args], {
      cwd: dir,
      env: { ...process.env, POSTGRES_URL: database.url, ...storageEnv },
      stdin: new Blob([input]),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [output, errors, code] = await Promise.all([
      Bun.readableStreamToText(child.stdout),
      Bun.readableStreamToText(child.stderr),
      child.exited,
    ])
    expect([code, errors]).toEqual([0, ''])
    return output
  }

  test('said while walking through the portal, read by a machine, heard and read by both sides', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU' })
    await context.addCookies([{ name: 'user', value: 'anna', url: server.origin }])
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    await page.goto(`${server.origin}/transactions`)
    const line = page.locator('[data-voice-line=say]')
    const panel = page.getByRole('dialog', { name: 'Чат с поддержкой' })
    await line.click()
    await panel.getByRole('button', { name: 'Голосом' }).click()
    await panel.getByRole('button', { name: 'Удалить запись' }).waitFor()
    /* The panel is shut and another page is opened: the recording goes on. */
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: 'Чаты' }).click()
    await line.getByText('0:03').waitFor()
    await line.click()
    await panel.locator('input[type=file]').setInputFiles(
      Array.from({ length: 12 }, (_, at) => ({
        name: `строка ${String(at + 1)}.csv`,
        mimeType: 'text/csv',
        buffer: Buffer.from(`${String(at)};накладная`),
      })),
    )
    await panel.getByText(/^12 файлов/u).waitFor()
    await panel.getByRole('button', { name: 'Отправить' }).click()
    await panel.getByText('Расшифровываем…').waitFor()

    const { files } = JSON.parse(await command('', 'files', '1', '--json')) as {
      files: { id: string; kind: string; mime: string; bytes: number; seconds: number; url: string; transcript: null }[]
    }
    expect(files.map(({ kind }) => kind)).toEqual([...Array.from({ length: 12 }, () => 'file'), 'voice'])
    const voice = files.at(-1)
    expect(voice!.mime).toBe('audio/webm;codecs=opus')
    expect(voice!.seconds).toBeWithin(3, 9)
    const sound = new Uint8Array(await (await fetch(voice!.url)).arrayBuffer())
    expect(sound).toHaveLength(voice!.bytes)
    /* EBML: what a machine recognises as webm. */
    expect(sound.subarray(0, 4)).toEqual(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3))

    await command('Не видно, какие накладные подписаны.\n', 'transcript', '1', voice!.id)
    /* Nobody reloads anything: the panel asks by itself. */
    await panel.getByText('Не видно, какие накладные подписаны.').waitFor({ timeout: 30_000 })
    await panel.getByText('расшифровано автоматически').waitFor()

    /* The recording comes from the storage, another origin: the browser hides from the page why it was not taken. */
    const loads: string[] = []
    const addresses: string[] = []
    page.on('response', async (response) => {
      const { url, headers } = { url: new URL(response.url()), headers: await response.allHeaders() }
      if (response.request().resourceType() !== 'media') return
      if (headers.location) addresses.push(headers.location)
      const said = response.status() < 300 || response.status() === 302 ? '' : await response.text().catch(String)
      const { range = '-' } = response.request().headers()
      loads.push(
        `${String(response.status())} ${url.pathname} asked ${range} got ${headers['content-range'] ?? '-'} ${headers['content-type'] ?? '-'} ${said}`,
      )
    })
    page.on('requestfailed', (request) => {
      if (request.resourceType() === 'media') loads.push(`failed: ${request.failure()?.errorText ?? '?'}`)
    })
    await panel.getByRole('button', { name: /^Слушать запись/u }).click()
    /* What has been played, not where it stands: at its end a recording goes back to the start. The rest says what was wrong. */
    const players = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('audio'), ({ played, paused, networkState, readyState, error }) => ({
          isHeard: Array.from({ length: played.length }, (_, at) => played.end(at) - played.start(at)).some(
            (length) => length > 0.5,
          ),
          paused,
          networkState,
          readyState,
          error: error?.message,
        })),
      )
    const deadline = Date.now() + 25_000
    let heard = await players()
    while (!heard.some(({ isHeard }) => isHeard) && Date.now() < deadline) {
      await page.waitForTimeout(100)
      heard = await players()
    }
    if (!heard.some(({ isHeard }) => isHeard)) {
      const answers = await Promise.all(
        [...addresses, voice!.url].map(async (address) => {
          const answer = await fetch(address, { headers: { range: 'bytes=0-' } })
          const body = Buffer.from(await answer.arrayBuffer())
          const said = body.subarray(0, 4).toString('hex') === '1a45dfa3' ? 'webm' : body.toString('utf8', 0, 500)
          return [answer.status, new URL(address).host, Object.fromEntries(answer.headers), body.length, said]
        }),
      )
      throw new Error(`not heard: ${JSON.stringify({ heard, loads, bytes: sound.length, answers }, undefined, 1)}`)
    }
    await context.close()
  })
})
