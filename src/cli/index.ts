#!/usr/bin/env bun
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import type { TestStack } from '../test/stack/index.ts'

const DEFAULT_STACK = 'test/stack.ts'

async function loadStack(file = DEFAULT_STACK): Promise<TestStack> {
  if (!existsSync(file)) throw new Error(`Нет ${file}: опишите в нём стенд — export default defineTestStack({ … })`)
  const { default: stack }: { default?: TestStack } = await import(resolve(file))
  if (stack === undefined) throw new Error(`${file}: нет default-экспорта с defineTestStack({ … })`)
  return stack
}

/* Each command loads only its own code: `split-output` and `deps-freshness` work where the project dependencies are absent. */
const COMMANDS: Record<string, { usage: string; run: (args: string[]) => Promise<void> }> = {
  check: {
    usage:
      '[--full] [--retry] [--but fmt:check] — все быстрые проверки проекта разом; с --full на зелёных ещё integration и e2e; с --retry до трёх упавших тестов получают вторую попытку; --but: шаги, которые идут отдельно',
    run: async (args) => (await import('./check.ts')).main(args, loadStack),
  },
  prepare: {
    usage: '— nuxt prepare, но только если изменилось то, от чего зависит .nuxt',
    run: async () => (await import('./prepare.ts')).main(),
  },
  'test:server': {
    usage: `[${DEFAULT_STACK}] — поднять стенд тестов и держать, пока не погасят; прогоны поднимают его и сами`,
    run: async ([file]) => (await loadStack(file)).serve(),
  },
  'test:down': {
    usage: `[${DEFAULT_STACK}] — погасить стенд тестов, кто бы его ни поднял, и браузеры`,
    run: async ([file]) => (await loadStack(file)).down(),
  },
  inspect: {
    usage:
      '[--ios] [--quick] [--only <страница>] [--update] — осмотреть страницы портала на стенде; с --ios — в симуляторе iOS на Mac',
    run: async (args) => (await import('./inspect.ts')).main(args),
  },
  'split-output': {
    usage: '<каталог .output> <куда> [слоёв] — разложить сборку на слои образа',
    run: async (args) => (await import('./split-output.ts')).main(args),
  },
  'publish-assets': {
    usage: '— залить чанки сборки в бакет CDN (из каталога .output)',
    run: async () => (await import('./publish-assets.ts')).publishAssets(),
  },
  'data-checks': {
    usage: '[server/checks.ts] — задать вопросы к данным базе из POSTGRES_URL; только чтение',
    run: async (args) => (await import('./data-checks.ts')).main(args),
  },
  compare: {
    usage:
      '<адрес сайта> [--with <.output | адрес>] [/путь …] — даст ли сборка посетителю другое: 0 — нет, 1 — да, 2 — не сверить, 3 — нет сборки',
    run: async (args) => (await import('./compare.ts')).main(args),
  },
  'check:live': {
    usage:
      '<адрес сайта> [--build <коммит>] [--closed /api/…] [--sign-in password] [--unknown-email refuse|allow] — жив ли сайт после выкатки',
    run: async (args) => (await import('./live.ts')).main(args),
  },
  'deps-freshness': {
    usage: '[--github-output <файл>] — какие закреплённые версии отстали от релизов',
    run: async (args) => (await import('./deps-freshness.ts')).main(args),
  },
}

const [name = '', ...args] = process.argv.slice(2)
const command = COMMANDS[name]
if (command === undefined) {
  const lines = Object.entries(COMMANDS).map(([key, { usage }]) => `  nuxt-stack ${key} ${usage}`)
  console.error(`${name === '' ? 'Не указана команда' : `Нет команды ${name}`}\n\n${lines.join('\n')}`)
  process.exit(1)
}
try {
  await command.run(args)
} catch (error) {
  console.error(`nuxt-stack ${name}: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
