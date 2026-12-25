import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { startBun } from '../stack/helpers/process.ts'
import { until } from '../stack/helpers/stands.ts'
import { createProject, type Project, removeProjects, run, start } from './helpers/project.ts'

/* When `nuxt-stack prepare` prepares `.nuxt` and when it does not. Instead of Nuxt there is a program that
   counts launches; that `.nuxt` is correct after a skip is checked by real Nuxt in prepare-nuxt.test.ts. */

setDefaultTimeout(300_000)
afterEach(removeProjects)

const PAGE = `<script setup lang="ts">
definePageMeta({ name: 'home', layout: 'wide' })

const count = 1
</script>

<template><p>{{ count }}</p></template>
`
const FILES = {
  'nuxt.config.ts': `import { limits } from './config/limits.ts'

export default defineNuxtConfig({ modules: ['@nuxt/ui'], runtimeConfig: { mail: process.env.MAIL_FROM, limits } })
`,
  /* Nuxt itself does not watch `scripts`, but this file is part of the config. */
  'config/limits.ts': "import { MAX } from '../scripts/max.ts'\n\nexport const limits = { MAX }\n",
  'scripts/max.ts': 'export const MAX = 1\n',
  'modules/audit.ts': 'export default () => {}\n',
  'bun.lock': '{}\n',
  'locales/ru.json': '{ "price": "Цена" }\n',
  'app/pages/index.vue': PAGE,
  'app/components/Price.vue': '<template><b>1</b></template>\n',
  'app/plugins/metrics.ts': "export default defineNuxtPlugin({ name: 'metrics', setup() {} })\n",
  'app/utils/price.ts': 'export const usePrice = () => 1\n',
  'shared/types/order.ts': 'export interface Order {\n  id: string\n}\n',
  'server/api/orders.get.ts': 'export default defineHandler(() => [])\n',
  'server/modules/orders.ts': 'export const list = () => []\n',
  'server/utils/db.ts': 'export const db = 1\n',
  'test/unit/a.test.ts': '',
  'docs/a.md': '',
  'node_modules/@nuxt/ui/package.json': '{ "version": "1.0.0" }\n',
}

/** A project in which `.nuxt` is already prepared. */
async function prepared(): Promise<Project> {
  const project = createProject({ files: FILES })
  expect(await run(project, ['prepare'])).toMatchObject({ code: 0 })
  expect(project.prepares()).toBe(1)
  return project
}

const edit =
  (file: keyof typeof FILES, from: string, to: string) =>
  (project: Project): void => {
    if (!FILES[file].includes(from)) throw new Error(`${file}: нет «${from}»`)
    project.write(file, FILES[file].replace(from, to))
  }
const added =
  (file: string, text = '<template><p /></template>\n') =>
  (project: Project): void =>
    project.write(file, text)
const gone =
  (file: keyof typeof FILES) =>
  (project: Project): void =>
    project.remove(file)

describe('готовит заново', () => {
  it.each<[string, (project: Project) => void]>([
    ['настройка в конфиге', edit('nuxt.config.ts', "['@nuxt/ui']", "['@nuxt/ui', '@nuxt/icon']")],
    ['файл, который конфиг берёт через другой', edit('scripts/max.ts', '1', '2')],
    ['файл каталога, о котором пакет не знает: его мог прочитать модуль', edit('locales/ru.json', 'Цена', 'Стоимость')],
    ['модуль проекта', edit('modules/audit.ts', '{}', '{ return 1 }')],
    ['новый модуль проекта', added('modules/export.ts', 'export default () => {}\n')],
    ['зависимость', ({ write }) => write('package.json', '{ "dependencies": { "nuxt": "4.7.1" } }')],
    ['версия в bun.lock', edit('bun.lock', '{}', '{ "a": 1 }')],
    [
      'пакет поставлен заново, а bun.lock прежний: он приехал раньше',
      ({ remove, write }) => {
        remove('node_modules/@nuxt/ui')
        write('node_modules/@nuxt/ui/package.json', '{ "version": "2.0.0" }\n')
      },
    ],
    ['страница появилась', added('app/pages/orders.vue')],
    ['страница исчезла', gone('app/pages/index.vue')],
    ['компонент появился', added('app/components/Total.vue')],
    ['компонент исчез', gone('app/components/Price.vue')],
    ['ручка появилась', added('server/api/users.get.ts', 'export default defineHandler(() => [])\n')],
    ['экспорт в app/utils', edit('app/utils/price.ts', '1\n', '1\nexport const useTotal = () => 2\n')],
    ['тип в shared', edit('shared/types/order.ts', 'Order', 'Purchase')],
    ['экспорт в server/utils: его видит #imports', edit('server/utils/db.ts', 'db', 'database')],
    ['имя плагина', edit('app/plugins/metrics.ts', "'metrics'", "'numbers'")],
    ['definePageMeta', edit('app/pages/index.vue', "'home'", "'start'")],
  ])('%s', async (_name, change) => {
    const project = await prepared()
    change(project)
    expect(await run(project, ['prepare'])).toMatchObject({ code: 0 })
    expect(project.prepares()).toBe(2)
    /* And again `nuxt prepare` is not needed. */
    await run(project, ['prepare'])
    expect(project.prepares()).toBe(2)
  })

  it('переменная, которую читает конфиг: ключ без значения и со значением — разные типы', async () => {
    const project = await prepared()
    await run(project, ['prepare'], { MAIL_FROM: 'a@example.com' })
    expect(project.prepares()).toBe(2)
    await run(project, ['prepare'], { MAIL_FROM: 'a@example.com', UNRELATED: '1' })
    expect(project.prepares()).toBe(2)
  })

  it('подготовленный проверкой .nuxt — другого проекта, а не этого', async () => {
    const project = createProject({ files: FILES })
    await run(project, ['prepare'], { NUXT_STACK_PREPARED: '/my-app' })
    expect(project.prepares()).toBe(1)
  })

  it('.nuxt пересобрала другая команда Nuxt', async () => {
    const project = await prepared()
    expect(await startBun(project.root, ['--bun', 'nuxt', 'dev']).exited).toBe(0)
    await run(project, ['prepare'])
    expect(project.prepares()).toBe(3)
  })

  it('прошлая подготовка упала', async () => {
    const project = await prepared()
    project.write('app/pages/orders.vue', PAGE)
    project.write('.tmp/broken', '')
    expect(await run(project, ['prepare'])).toMatchObject({ code: 1, last: expect.stringContaining('с кодом 3') })
    project.remove('.tmp/broken')
    expect(await run(project, ['prepare'])).toMatchObject({ code: 0 })
    expect(project.prepares()).toBe(3)
  })

  it('прошлая упала, когда .nuxt держал dev-сервер: его она правит на месте и могла бросить на половине', async () => {
    const project = await prepared()
    for (const file of ['app/pages/orders.vue', '.tmp/dev', '.tmp/broken']) project.write(file, '')
    expect(await run(project, ['prepare'])).toMatchObject({ code: 1 })
    for (const file of ['app/pages/orders.vue', '.tmp/broken']) project.remove(file)
    expect(await run(project, ['prepare'])).toMatchObject({ code: 0 })
    expect(project.prepares()).toBe(3)
  })

  it('файл появился посреди подготовки: увидеть его она могла не успеть', async () => {
    const project = createProject({ files: FILES })
    project.write('.tmp/hold', '')
    const first = start(project, ['prepare'])
    await until('подготовка идёт', () => project.prepares() === 1, 120_000)
    project.write('app/pages/orders.vue', PAGE)
    project.remove('.tmp/hold')
    expect(await first.exited).toBe(0)
    await run(project, ['prepare'])
    expect(project.prepares()).toBe(2)
  })

  it('исходники самого пакета: до выпуска их кладут мимо bun.lock', async () => {
    const project = createProject({ files: FILES })
    const installed = join(project.root, 'node_modules/@mttzzz/nuxt-stack/src')
    mkdirSync(installed, { recursive: true })
    cpSync(join(import.meta.dirname, '../../src'), installed, { recursive: true })
    const prepare = () => startBun(project.root, [join(installed, 'cli/index.ts'), 'prepare']).exited
    expect([await prepare(), await prepare(), project.prepares()]).toEqual([0, 0, 1])
    project.write('node_modules/@mttzzz/nuxt-stack/src/module.ts', 'export default 1\n')
    expect([await prepare(), project.prepares()]).toEqual([0, 2])
  })

  /* The fingerprint does not see such things, so it does not skip at all. */
  it.each<[string, string, (project: Project) => void]>([
    ['слой вне проекта', '../base/app/utils/price', added('.tmp/import', '../../../base/app/utils/price')],
    ['файл из каталога, где Nuxt искать не должен', 'test/price', added('.tmp/import', '../../test/price')],
    ['автоимпорт из своего каталога сервера', 'server/lib/price', added('.tmp/import', '../../server/lib/price')],
    [
      'слой из одних настроек',
      'слой из extends',
      edit('nuxt.config.ts', '{ modules', "{ extends: ['../base'], modules"),
    ],
  ])('каждый раз, если есть %s', async (_name, named, change) => {
    const project = createProject({ files: FILES })
    change(project)
    expect(await run(project, ['prepare'])).toMatchObject({ code: 0, last: expect.stringContaining(named) })
    await run(project, ['prepare'])
    expect(project.prepares()).toBe(2)
  })

  it('конфиг не разобрать — решает сам Nuxt, и каждый раз', async () => {
    const project = createProject({ files: { ...FILES, 'nuxt.config.ts': "import './gone.ts'\n" } })
    expect(await run(project, ['prepare'])).toMatchObject({ code: 0 })
    await run(project, ['prepare'])
    expect(project.prepares()).toBe(2)
  })
})

describe('не готовит', () => {
  it.each<[string, (project: Project) => void]>([
    ['ничего не менялось', () => {}],
    [
      'файл в корне записан заново тем же',
      ({ remove, write }) => {
        remove('bun.lock')
        write('bun.lock', FILES['bun.lock'])
      },
    ],
    ['тело страницы', edit('app/pages/index.vue', 'const count = 1', 'const count = 2')],
    ['вид компонента', edit('app/components/Price.vue', '1', '2')],
    ['тело ручки', edit('server/api/orders.get.ts', '[]', '[1]')],
    ['экспорт в модуле сервера', edit('server/modules/orders.ts', 'list', 'find')],
    ['тесты', added('test/unit/b.test.ts', '')],
    ['документы', ({ write }) => [write('docs/b.md', ''), write('AGENTS.md', '')]],
  ])('%s', async (_name, change) => {
    const project = await prepared()
    change(project)
    const { code, output } = await run(project, ['prepare'])
    expect(output).toContain('nuxt prepare не нужен')
    expect([code, project.prepares()]).toEqual([0, 1])
  })
})
