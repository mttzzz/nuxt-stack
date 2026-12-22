import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { checkout } from '../../src/test/guards/checkout.ts'
import type { Exceptions } from '../../src/test/guards/guard.ts'
import { publicPagesGuard } from '../../src/test/guards/public-pages.ts'

const directories: string[] = []
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true })
})

const page = (meta: string): string => `<script setup lang="ts">
definePageMeta(${meta})
</script>

<template><h1 /></template>
`

const PROJECT = {
  'nuxt.config.ts': "export default defineNuxtConfig({ stack: { access: { publicPages: ['/docs'] } } })\n",
  'app/pages/auth/signin.vue': page("{ layout: 'no-auth', access: 'public' }"),
  'app/pages/invite.vue': page("{ access: 'public' }"),
  /* Вложенная страница наследует мету родителя. */
  'app/pages/invite/[code].vue': page('{}'),
  /* Слова правила в комментарии и строке открытой страницу не делают. */
  'app/pages/index.vue': page("{ title: \"access: 'public'\" /* access: 'public' */, ability: 'viewUsers' }"),
  'layers/help/app/pages/help.vue': page('{ access: `public` }'),
}

const REASONS: Exceptions = {
  'app/pages/auth/signin.vue': 'вход',
  'app/pages/invite.vue': 'приглашение открывает тот, у кого учётной записи нет',
  'app/pages/invite/[code].vue': 'то же',
  'layers/help/app/pages/help.vue': 'справка',
  '/docs': 'описание API для чужих разработчиков',
}

/** Нарушения каждого правила гарда в проекте из этих файлов. */
async function violations(open: Exceptions, files: Record<string, string> = PROJECT): Promise<(readonly string[])[]> {
  const root = mkdtempSync(join(tmpdir(), 'public-pages-'))
  directories.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const rules = publicPagesGuard.rules(checkout(root), open)
  return Promise.all(Object.values(rules).map(async (check) => check()))
}

describe('гард открытых страниц', () => {
  test('все открытые названы с причинами — зелёный; проект без открытых страниц — тоже', async () => {
    expect(await violations(REASONS)).toEqual([[], [], []])
    const closed = { 'nuxt.config.ts': 'export default {}\n', 'app/pages/index.vue': page('{}') }
    expect(await violations({}, closed)).toEqual([[], [], []])
  })

  test.each(Object.keys(REASONS))('%s не назван или назван без причины', async (name) => {
    const { [name]: _reason, ...forgotten } = REASONS
    for (const open of [forgotten, { ...REASONS, [name]: ' ' }]) {
      // oxlint-disable-next-line no-await-in-loop -- по очереди
      const [unnamed] = await violations(open)
      expect(unnamed).toEqual([expect.stringContaining(`${name}: открыта без входа`)])
    }
  })

  test('запись о закрытой или несуществующей странице', async () => {
    const [, stale] = await violations({ ...REASONS, 'app/pages/index.vue': 'главная', '/old': 'была' })
    expect(stale).toEqual([
      expect.stringContaining('app/pages/index.vue: исключение больше не нужно'),
      expect.stringContaining('/old: исключение больше не нужно'),
    ])
  })

  test('открытая страница требует права', async () => {
    const files = { ...PROJECT, 'app/pages/invite.vue': page("{ access: 'public', ability: 'viewUsers' }") }
    const [, , both] = await violations(REASONS, files)
    expect(both).toEqual([expect.stringContaining("app/pages/invite.vue: и access: 'public', и ability")])
  })
})
