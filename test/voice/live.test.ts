import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { cp, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { pgTable, text as words } from 'drizzle-orm/pg-core'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core'

import { migrate } from '../../src/migrate/index.ts'
import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { type RealtimeKit, startRealtime } from '../../src/realtime/gate/kit.ts'
import { telegramSchema } from '../../src/telegram/link/migrate.ts'
import { voiceSchema } from '../../src/voice/migrate.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { openVoiceDatabase, type VoiceTestDatabase } from './server-kit.ts'

/* A portal with `stack.voice`, `stack.telegram` and `stack.realtime` that says nothing about the tables of the parts: a built server, real
   Postgres, the real gate and Centrifugo, a browser for each person. */

setDefaultTimeout(120_000)

const LAYOUT = `<script setup lang="ts">
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar id="default" :default-size="22">
      <template #footer><VoiceMenu :pages="MENU" /></template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header><UDashboardNavbar :title="String($route.meta.title ?? '')" /></template>
      <template #body><slot /></template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
`
const PLUGIN = `import { provideAccess } from '@mttzzz/nuxt-stack/access/client'
import { provideRealtime, useRealtimeState } from '@mttzzz/nuxt-stack/realtime/client'

const cookie = (name: string) => decodeURIComponent(new RegExp('(?:^|; )' + name + '=([^;]+)').exec(document.cookie)?.[1] ?? '')

export default defineNuxtPlugin({
  enforce: 'post',
  setup() {
    const id = cookie('user')
    const session = shallowRef({
      data: { user: { id }, session: { id: 's1' } }, error: null, isPending: false, isRefetching: false, refetch: async () => {},
    })
    provideAccess({ session, abilities: {} })
    provideRealtime({}, { url: cookie('live') })
    Object.assign(globalThis, { liveState: () => useRealtimeState().value.is })
  },
})
`
const PROFILE = `<script setup lang="ts">
import { useTelegramRow } from '@mttzzz/nuxt-stack/telegram/client'

definePageMeta({ title: 'Профиль' })
const row = useTelegramRow()
</script>

<template><p data-testid="telegram">{{ row?.state }} {{ row?.account }}</p></template>
`
const FILES = {
  'app/layouts/default.vue': LAYOUT,
  'app/plugins/session.client.ts': PLUGIN,
  'app/pages/profile.vue': PROFILE,
  'server/realtime.ts': `import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'
import { defineTables, watch } from '@mttzzz/nuxt-stack/realtime/changes'

import { db, people } from './utils/db'

export default defineRealtime({ db, tables: defineTables({ people: watch(people, ['id'], () => ['all']) }) })
`,
  'server/telegram.ts': `import { defineTelegramLink } from '@mttzzz/nuxt-stack/telegram/link'
import { sql } from 'drizzle-orm'

import { db } from './utils/db'

export default defineTelegramLink({
  db,
  bot: () => ({ token: 't', name: 'my_app_bot' }),
  changed: (person) => db.execute(sql\`insert into signals (ids) values (\${'telegram ' + person})\`),
})
`,
}

/* The one table of the portal: whom `people` of its `defineVoice` asks. */
const people = pgTable('people', {
  id: words().primaryKey(),
  name: words().notNull(),
  email: words().notNull(),
  note: words(),
})
const tables = defineTables({ people: watch(people, ['id'], () => ['all']) })

const KEY = 'my-app-key-of-32-characters-long'
let database: VoiceTestDatabase
let kit: RealtimeKit
let dir: string
let browser: Browser
const servers: RunningServer[] = []
const contexts: BrowserContext[] = []

beforeAll(async () => {
  ;[database, kit, dir, browser] = await Promise.all([
    openVoiceDatabase(174),
    startRealtime({ portals: { 'my-app': KEY } }),
    installFixture({
      fixture: join(import.meta.dir, 'fixtures/pages'),
      project: ['@iconify-json', '@nuxt', '@tanstack', 'centrifuge', 'drizzle-orm', 'postgres', 'tailwindcss', 'zod'],
    }),
    chromium.launch(),
  ])
  await cp(join(import.meta.dir, 'fixtures/server-app/server'), join(dir, 'server'), { recursive: true })
  await Promise.all(Object.entries(FILES).map(([name, text]) => Bun.write(join(dir, name), text)))
  const change = async (name: string, from: string, to: string) => {
    const file = Bun.file(join(dir, name))
    await Bun.write(file, (await file.text()).replace(from, to))
  }
  await change('nuxt.config.ts', 'stack: {', 'stack: { access: true, realtime: true, telegram: true,')
  await change('server/voice.ts', 'limit: 10,', "limit: 10,\n  live: ['people'],")
  await mkdir(join(dir, 'drizzle/20260101000000_init'), { recursive: true })
  await Bun.write(join(dir, 'drizzle/20260101000000_init/migration.sql'), 'select 1;\n')
  await buildFixture(dir, {})
}, 600_000)

afterAll(async () => {
  await browser?.close()
  await Promise.all([database?.close(), kit?.stop(), dir && removeFixture(dir)])
})

const clean = (): Promise<unknown> =>
  database.client.unsafe(
    'drop schema if exists nuxt_stack_realtime, nuxt_stack_telegram, nuxt_stack_voice, nuxt_stack_uploads, nuxt_stack_operations, drizzle cascade',
  )

beforeEach(async () => {
  await clean()
  /* The step of live messages stands first: a portal that has listed them so is live from the first rollout all the same. */
  await migrate({
    url: database.url,
    drizzleFolder: join(dir, 'drizzle'),
    steps: [realtimeSchema({ tables }), voiceSchema(), telegramSchema()],
    log: () => {},
  })
  await database.reset()
})
afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()))
  await Promise.all(
    servers.splice(0).map(async (server) => {
      server.kill('SIGKILL')
      await server.exited
    }),
  )
})

/** `gate: false`: a portal without live messages, though the switch is on. */
async function start({ gate = true } = {}): Promise<RunningServer> {
  const server = await startServer(dir, {
    POSTGRES_URL: database.url,
    NO_STORAGE: '1',
    ...(gate && { REALTIME_GATE_URL: kit.gate, REALTIME_GATE_KEY: KEY }),
  })
  servers.push(server)
  return server
}

async function open(server: RunningServer, who: string, path = '/', isLive = true) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' })
  contexts.push(context)
  await context.addCookies([
    { name: 'user', value: who, url: server.origin },
    { name: 'live', value: encodeURIComponent(kit.url), url: server.origin },
  ])
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const reads: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET' && pathname.startsWith('/api/voice')) reads.push(pathname)
  })
  await page.goto(server.origin + path)
  if (isLive) await page.waitForFunction(() => Reflect.get(window, 'liveState')?.() === 'live')
  return { page, reads }
}

const line = (page: Page) => page.locator('[data-voice-line=say]')
const chat = (page: Page) => page.getByRole('dialog', { name: 'Чат с поддержкой' })

async function command(input: string, ...args: string[]): Promise<void> {
  const child = Bun.spawn(['bun', '.output/server/voice.mjs', ...args], {
    cwd: dir,
    env: { ...process.env, POSTGRES_URL: database.url },
    stdin: new Blob([input]),
    stderr: 'pipe',
  })
  expect([await child.exited, await Bun.readableStreamToText(child.stderr)]).toEqual([0, ''])
}

const signals = async (): Promise<string[]> =>
  (await database.client<Array<{ ids: string }>>`select ids from signals order by n`).map(({ ids }) => ids)

async function write(page: Page, text: string): Promise<void> {
  await chat(page).getByRole('textbox').first().fill(text)
  await chat(page).getByRole('button', { name: 'Отправить' }).click()
}

test('a word and its answer, the taken mark, a transcript of the command and the dots reach the other side by themselves', async () => {
  const server = await start()
  const [anna, boss, boris] = await Promise.all([
    open(server, 'anna'),
    open(server, 'boss', '/inbox'),
    open(server, 'boris'),
  ])
  /* A tab reads its screen once more after it has connected, for what it may have missed. */
  await boris.page.waitForTimeout(4000)
  boris.reads.length = 0
  await line(anna.page).click()
  const times: Record<string, number> = {}
  const seen = async (what: string, from: number, shown: Promise<unknown>): Promise<void> => {
    await shown
    times[what] = Math.round(performance.now() - from)
  }

  await write(anna.page, 'Не хватает отбора')
  let from = performance.now()
  await seen('word', from, boss.page.getByText('Не хватает отбора').waitFor())

  from = performance.now()
  await boss.page.getByRole('button', { name: 'Взять в работу' }).click()
  await seen('taken', from, chat(anna.page).getByText('Взяли в работу').waitFor())

  await boss.page.getByRole('button', { name: 'Ответить' }).click()
  await boss.page.getByPlaceholder(/./u).last().fill('Сделаем на этой неделе')
  from = performance.now()
  await boss.page.keyboard.press('Control+Enter')
  await seen('answer', from, chat(anna.page).getByText('Сделаем на этой неделе', { exact: true }).waitFor())

  await database.client`
    insert into nuxt_stack_voice.files (id, message_id, key, name, type, size, seconds, peaks)
    values ('f1', 1, 'k', 'voice.webm', 'audio/webm', 10, 5, '[1,2]')`
  await chat(anna.page).getByText('Расшифровываем…').waitFor()
  await command('Не видно накладных', 'transcript', '1', 'f1')
  from = performance.now()
  await seen('transcript', from, chat(anna.page).getByText('Не видно накладных').first().waitFor())
  /* It is in no list of theirs any more, only kept in front of them. */
  await boss.page.getByText('Не видно накладных').first().waitFor()

  await anna.page.keyboard.press('Escape')
  await chat(anna.page).waitFor({ state: 'hidden' })
  await command('Готово, посмотрите', 'answer', '1')
  from = performance.now()
  await seen('dot', from, anna.page.locator('[data-voice-line=say][aria-label*="есть ответ"]').waitFor())
  process.stdout.write(`seen by the other side, ms: ${JSON.stringify(times)}\n`)
  for (const ms of Object.values(times)) expect(ms).toBeLessThan(6000)

  /* The person beside them has heard nothing, and nobody was told a second time. */
  expect(boris.reads).toEqual([])
  expect(await signals()).toEqual([])

  await line(anna.page).click()
  await chat(anna.page).getByText('Готово, посмотрите', { exact: true }).waitFor()
  await anna.page.waitForTimeout(1500)
  anna.reads.length = 0
  boss.reads.length = 0
  await database.client`update nuxt_stack_voice.messages set printed_at = now(), signal = true`
  await database.client`update nuxt_stack_voice.replies set told_at = now(), tell_tries = 2`
  await anna.page.waitForTimeout(17_000)
  expect([anna.reads, boss.reads]).toEqual([[], []])
})

test('the message somebody is answering stays in front of them when another one takes it', async () => {
  const server = await start()
  await database.client`insert into nuxt_stack_voice.messages (person, text) values ('anna', 'Первое'), ('anna', 'Второе')`
  const { page } = await open(server, 'boss', '/inbox')
  await page.locator('[data-voice-inbox-item="1"]').getByRole('button', { name: 'Ответить' }).click()
  await page.getByPlaceholder(/./u).last().fill('Полслова')
  await command('', 'take', '1')
  await command('', 'take', '2')
  await page.locator('[data-voice-inbox-item="2"]').waitFor({ state: 'detached' })
  expect(await page.getByPlaceholder(/./u).last().inputValue()).toBe('Полслова')
})

test('what `people` of the portal asks is named by it: another name of the author reaches the open inbox, and the menu is read too', async () => {
  const server = await start()
  await database.client`insert into nuxt_stack_voice.messages (person, text) values ('anna', 'Первое')`
  const { page, reads } = await open(server, 'boss', '/inbox')
  await page.locator('[data-voice-inbox-item="1"]').waitFor()
  await page.waitForTimeout(1500)
  reads.length = 0
  await database.client`update people set name = 'Анна Новая' where id = 'anna'`
  await page.getByText('Анна Новая').first().waitFor({ timeout: 5000 })
  await page.waitForTimeout(1000)
  expect(reads.toSorted()).toEqual(['/api/voice', '/api/voice/inbox'])
})

test('Telegram connected on a phone shows in the open profile', async () => {
  const server = await start()
  const { page } = await open(server, 'anna', '/profile')
  await page.getByTestId('telegram').getByText('off').waitFor()
  await database.client`insert into nuxt_stack_telegram.links (person, chat, username) values ('anna', '7', 'anna_kov')`
  await page.getByTestId('telegram').getByText('on @anna_kov').waitFor({ timeout: 3000 })
})

test('without a gate the open chat asks by itself, and `changed` of the project is called', async () => {
  const server = await start({ gate: false })
  const { page, reads } = await open(server, 'anna', '/', false)
  await line(page).click()
  await write(page, 'Кто-нибудь тут?')
  await until('the signal', async () => ((await signals()).includes('anna,team') ? true : undefined))
  await page.waitForTimeout(2000)
  reads.length = 0
  await page.waitForTimeout(16_000)
  expect(reads).toContain('/api/voice/messages')
})

test('a migrator without the step of live messages: said in the log, and everything goes on as without them', async () => {
  await database.client`drop schema nuxt_stack_realtime cascade`
  const server = await start()
  await until('the log', async () => (server.output().includes('нужен шаг realtimeSchema') ? true : undefined))
  const { page, reads } = await open(server, 'anna')
  await line(page).click()
  await write(page, 'Кто-нибудь тут?')
  await until('the signal', async () => ((await signals()).includes('anna,team') ? true : undefined))
  await page.waitForTimeout(2000)
  reads.length = 0
  await page.waitForTimeout(16_000)
  expect(reads).toContain('/api/voice/messages')
})
