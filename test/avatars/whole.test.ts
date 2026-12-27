import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cp } from 'node:fs/promises'
import { join } from 'node:path'

import type { Browser, BrowserContext, Page } from 'playwright-core'

import { avatarsSchema } from '../../src/avatars/migrate.ts'
import { avatarAt } from '../../src/avatars/types.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, removeFixture, stylesOf } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { photoJpeg } from './server-pictures.ts'

/* The window, the list and the server as one portal: a browser per person, real Postgres, nothing answered by the test. */

setDefaultTimeout(120_000)

let database: TestDatabase
let dir: string
let server: RunningServer

const PEOPLE_PAGE = `<script setup lang="ts">
import AvatarEdit from '@mttzzz/nuxt-stack/avatars/edit'
import PersonAvatar from '@mttzzz/nuxt-stack/avatars/person'

const people = ref<{ id: string; image: string | null }[]>([])
const load = async () => {
  people.value = await $fetch('/api/people')
}
onMounted(load)
const NAMES: Record<string, string> = { anna: 'Анна Ковалёва', boris: 'Борис Орлов', boss: 'Пётр Главный' }
const { who, owner } = useRoute().query as Record<string, string>
const shown = computed(() => people.value.find(({ id }) => id === (owner ?? who)))
</script>

<template>
  <main class="p-4">
    <AvatarEdit v-if="shown" :name="NAMES[shown.id]!" :image="shown.image" :owner="owner" @saved="load" />
    <ul>
      <li v-for="{ id, image } in people" :key="id" :data-who="id"><PersonAvatar :name="NAMES[id]!" :image="image" /></li>
    </ul>
  </main>
</template>
`

beforeAll(async () => {
  database = await openTestDatabase(143)
  const { client } = database
  await client`drop schema if exists nuxt_stack_avatars cascade`
  await client`drop table if exists people, salons, sessions, signals`
  await client`create table people (id text primary key, image text)`
  await client`create table salons (id text primary key, image text)`
  await client`create table sessions (token text primary key, person text not null)`
  await client`create table signals (owner text not null)`
  await avatarsSchema().run(client, () => {})
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/tab'),
    project: ['@iconify-json', '@nuxt', 'drizzle-orm', 'postgres', 'tailwindcss'],
  })
  await cp(join(import.meta.dir, 'fixtures/app/server'), join(dir, 'server'), { recursive: true })
  await Bun.write(join(dir, 'app/pages/people.vue'), PEOPLE_PAGE)
  await Bun.write(
    join(dir, 'server/api/people.get.ts'),
    `import { defineHandler } from 'nitro/h3'\nimport { db, people } from '../utils/db'\nexport default defineHandler(() => db.select().from(people).orderBy(people.id))\n`,
  )
  await buildFixture(dir, { POSTGRES_URL: 'postgres://nobody:nothing@127.0.0.1:1/none' })
  server = await startServer(dir, { POSTGRES_URL: database.url })
}, 600_000)

afterAll(async () => {
  server?.kill('SIGKILL')
  await server?.exited
  await Promise.all([database?.client.end(), dir && removeFixture(dir)])
})

beforeEach(async () => {
  const { client } = database
  await client`truncate nuxt_stack_avatars.owners, nuxt_stack_avatars.images, people, sessions, signals`
  await client`insert into people (id) values ('anna'), ('boris'), ('boss')`
  await client`insert into sessions (token, person) values ('anna', 'anna'), ('boris', 'boris'), ('boss', 'boss')`
})

const columnOf = async (id: string): Promise<string | null> => {
  const [row] = await database.client`select image from people where id = ${id}`
  return row!.image as string | null
}

test('the styles of the part come with it', async () => {
  expect(await stylesOf(dir)).toContain('100vmax')
})

test('an owner that is no name is a refusal, not a failure', async () => {
  for (const owner of ['%E0%A4%A', '%00', 'nobody']) {
    const response = await fetch(`${server.origin}/api/avatars/of/${owner}`, {
      method: 'DELETE',
      headers: { cookie: 'user=boss' },
    })
    expect([owner, response.status < 500]).toEqual([owner, true])
  }
})

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  const contexts: BrowserContext[] = []
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()))
  })

  async function enter(who: string | undefined, query: string): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, locale: 'ru-RU' })
    contexts.push(context)
    if (who) await context.addCookies([{ name: 'user', value: who, url: server.origin }])
    const page = await context.newPage()
    await page.goto(`${server.origin}/people?${query}`)
    await page.locator('[data-who=boss]').waitFor()
    return page
  }
  const small = (page: Page, who: string) => page.locator(`[data-who=${who}]`)
  const sideOf = (page: Page, who: string): Promise<number | undefined> =>
    small(page, who)
      .locator('img')
      .evaluateAll(([image]) => (image as HTMLImageElement | undefined)?.naturalWidth)

  async function choose(page: Page, file: Uint8Array): Promise<void> {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: /^(?:Загрузить фото|Изменить)$/u }).click()
    await (await chooser).setFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(file) })
    await page.getByRole('dialog').getByRole('button', { name: 'Сохранить' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  }

  test('a photo goes through the window into the column, and others see its small copy; a guest sees none', async () => {
    const anna = await enter('anna', 'who=anna')
    expect(await small(anna, 'anna').innerText()).toBe('АК')
    await choose(anna, await photoJpeg(2400, 1600))
    const image = await until('the column', async () => (await columnOf('anna')) ?? undefined)
    await until('her own list', async () => ((await sideOf(anna, 'anna')) ? true : undefined))

    const boris = await enter('boris', 'who=boris')
    await until('the small copy', async () => ((await sideOf(boris, 'anna')) === 96 ? true : undefined))
    expect(await small(boris, 'anna').locator('img').getAttribute('src')).toBe(avatarAt(image, 32)!)
    expect(await small(boris, 'boris').innerText()).toBe('БО')

    const guest = await enter(undefined, 'who=boris')
    await until('the initials', async () => ((await small(guest, 'anna').innerText()) === 'АК' ? true : undefined))

    /* Taken away: the question first, then the initials for everybody. */
    await anna.getByRole('button', { name: 'Убрать' }).click()
    await anna.getByRole('dialog').getByRole('button', { name: 'Убрать' }).click()
    await until('no picture', async () => ((await columnOf('anna')) === null ? true : undefined))
    await until('her initials', async () => ((await small(anna, 'anna').innerText()) === 'АК' ? true : undefined))
  })

  test('somebody else’s picture is changed only by who may', async () => {
    const boss = await enter('boss', 'who=boss&owner=anna')
    await choose(boss, await photoJpeg(600, 600))
    expect(await columnOf('anna')).not.toBeNull()

    const boris = await enter('boris', 'who=boris&owner=anna')
    const before = await columnOf('anna')
    const chooser = boris.waitForEvent('filechooser')
    await boris.getByRole('button', { name: 'Изменить' }).click()
    await (
      await chooser
    ).setFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await photoJpeg(500, 500)) })
    await boris.getByRole('dialog').getByRole('button', { name: 'Сохранить' }).click()
    await boris.getByRole('dialog').getByText('Менять это фото вам нельзя').waitFor()
    expect(await columnOf('anna')).toBe(before)
  })
})
