import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cp, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { parse } from 'acorn'

import { FACTORY_ICON_SCAN } from '../../src/defaults/setup.ts'
import {
  buildFixture,
  type FixtureOptions,
  installFixture,
  removeFixture,
  type RunningServer,
  startServer,
} from '../server/helpers/fixture.ts'

/* Проект без единой заводской настройки и тот же проект со своими: каждая проверяется на собранном сервере и его выводе. */

const BUILD_TIMEOUT_MS = 300_000
const FIXTURES = join(import.meta.dirname, 'fixtures')

const directories: string[] = []
const servers: RunningServer[] = []

/* `files` — то, что проект держит сверх общей фикстуры. Сборщика пакет в своих зависимостях не видит, как и у проекта: тот приходит с Nuxt. */
async function build(
  options: FixtureOptions,
  files: Record<string, string> = {},
): Promise<{ dir: string; output: string }> {
  const dir = await installFixture(['vite', 'rolldown'], { fixture: join(FIXTURES, 'app'), extra: ['@nuxt/kit'] })
  directories.push(dir)
  await cp(join(FIXTURES, 'icon'), join(dir, 'node_modules', '@nuxt', 'icon'), { recursive: true })
  await Promise.all(Object.entries(files).map(([file, text]) => Bun.write(join(dir, file), text)))
  return { dir, output: await buildFixture(dir, options) }
}

afterAll(async () => {
  for (const server of servers) server.kill('SIGKILL')
  await Promise.all(directories.map(removeFixture))
})

interface Built {
  dir: string
  /** Вывод сборки. */
  output: string
  server: RunningServer
}

/* Скрипты или стили браузера: имя → текст. */
async function scriptsOf(dir: string, extension = '.js'): Promise<Map<string, string>> {
  const assets = join(dir, '.output', 'public', '_nuxt')
  const names = (await readdir(assets)).filter((name) => name.endsWith(extension))
  return new Map(
    await Promise.all(names.map(async (name) => [name, await Bun.file(join(assets, name)).text()] as const)),
  )
}

/* Чем стали настройки в скриптах браузера. Общее для макета и страницы входа без макета: лежит ли оно в одном файле с меню и под своим ли
   именем вышло из него. */
async function scriptsOutcome(dir: string) {
  const texts = [...(await scriptsOf(dir)).values()]
  const styles = [...(await scriptsOf(dir, '.css')).values()].join('\n')
  const brand = texts.filter((text) => text.includes('марка с '))
  expect(brand).toHaveLength(1)
  return {
    layoutChunk: brand[0]!.includes('меню из '),
    fullExportNames: brand[0]!.includes(' as brand'),
    scope: /\[data-v-(?<id>[\da-f]{8})\]\{color:gray/u.exec(styles)?.groups?.id,
  }
}

/* Скрипты, которые пакет вставил в страницу: разобранные как ES5, они обязаны быть без отступов. */
async function inlineScripts(server: RunningServer): Promise<string[]> {
  const html = await (await fetch(server.origin)).text()
  return Array.from(html.matchAll(/<script data-nuxt-stack="(?<name>[^"]+)">(?<code>.*?)<\/script>/gsu), (match) => {
    const { name = '', code = '' } = match.groups ?? {}
    parse(code, { ecmaVersion: 5 })
    return code.includes('\n') ? `${name}: не минифицирован` : name
  })
}

/* Что получилось из сборки: пресет Nitro, сжатые копии статики, куски макета и опции модуля иконок. */
async function outcome({ dir, server }: Built) {
  const { preset }: { preset: string } = await Bun.file(join(dir, '.output', 'nitro.json')).json()
  const assets = join(dir, '.output', 'public', '_nuxt')
  const chunks = await readdir(assets)
  const icon: { clientBundle: { scan?: unknown } } = await Bun.file(join(dir, 'icon-options.json')).json()
  const hidden = await fetch(`${server.origin}/api/hidden`)
  const types: { vueCompilerOptions: Record<string, unknown> } = await Bun.file(
    join(dir, '.nuxt', 'tsconfig.app.json'),
  ).json()
  return {
    preset,
    compressed: ['.br', '.gz'].filter((extension) => chunks.some((file) => file.endsWith(extension))),
    greet: await (await fetch(`${server.origin}/api/greet`)).json(),
    hidden: hidden.status,
    scan: icon.clientBundle.scan,
    inline: await inlineScripts(server),
    unknownComponents: types.vueCompilerOptions.checkUnknownComponents,
    unknownDirectives: types.vueCompilerOptions.checkUnknownDirectives,
    ...(await scriptsOutcome(dir)),
  }
}

async function start(built: { dir: string; output: string }): Promise<Built> {
  const server = await startServer(built.dir, { HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' })
  servers.push(server)
  return { ...built, server }
}

const GUARD_SCRIPTS = ['deploy-guard-dead-load', 'deploy-guard-load-watchdog', 'deploy-guard-importmap-check']

describe('проект без своих настроек', () => {
  let built: Built

  beforeAll(async () => {
    built = await start(await build({ runtime: 'node' }))
  }, BUILD_TIMEOUT_MS)

  test('пресет bun с входом пакета, сжатая статика, без автоимпорта сервера и скан иконок с .ts', async () => {
    expect(built.server.output()).toContain('[nuxt-stack]')
    expect(built.output).not.toContain("Could not resolve 'bun'")
    expect(await outcome(built)).toEqual({
      preset: 'bun',
      compressed: ['.br', '.gz'],
      greet: { greet: 'undefined', env: 'object' },
      hidden: 200,
      scan: FACTORY_ICON_SCAN,
      inline: GUARD_SCRIPTS,
      unknownComponents: true,
      unknownDirectives: true,
      layoutChunk: false,
      fullExportNames: true,
      scope: expect.stringMatching(/^[\da-f]{8}$/u),
    })
  })

  /* Правка берёт из входного файла то, чего не брал никто: при коротких именах экспорта они сдвинулись бы у всех, кто на него ссылается. */
  test(
    'правка одной страницы меняет имена только ей и входному файлу',
    async () => {
      const before = await scriptsOf(built.dir)
      await Bun.write(
        join(built.dir, 'app', 'pages', 'index.vue'),
        '<script setup lang="ts">\nconst count = ref(1)\nconst double = computed(() => count.value * 2)\n</script>\n\n<template>\n  <button @click="count += 1">главная {{ double }}</button>\n</template>\n',
      )
      await buildFixture(built.dir, { runtime: 'node' })
      const after = await scriptsOf(built.dir)

      const renamed = [...before].filter(([name]) => !after.has(name))
      expect({ all: before.size, renamed: renamed.length }).toEqual({ all: 7, renamed: 2 })
      expect(renamed.some(([, text]) => text.includes('главная'))).toBe(true)
    },
    BUILD_TIMEOUT_MS,
  )

  /* Имя входного файла Nuxt прячет за `#entry`, поэтому от него самого имена чанков не зависят, а список предзагрузки Vite дописывает уже после
     хешей. Браузер держит чанк год: вернувшемуся старые стили легли бы поверх новых. */
  test(
    'правка общих стилей: у файла с прежним именем прежнее и содержимое',
    async () => {
      const options: FixtureOptions = { runtime: 'node', config: { css: ['~/assets/main.css'] } }
      const { dir } = await build(options, {
        'app/assets/main.css': 'button { color: red }\n',
        'app/pages/index.vue':
          '<script setup lang="ts">\nconst Note = defineAsyncComponent(() => import(\'../parts/note.vue\'))\n</script>\n\n<template>\n  <Note />\n</template>\n',
        'app/parts/note.vue':
          '<script setup lang="ts">\nconst count = ref(1)\n</script>\n\n<template>\n  <button @click="count += 1">заметка {{ count }}</button>\n</template>\n',
      })
      const before = await scriptsOf(dir)
      await Bun.write(join(dir, 'app', 'assets', 'main.css'), 'button { color: blue }\n')
      await buildFixture(dir, options)

      const kept = [...(await scriptsOf(dir))].filter(([name]) => before.has(name))
      expect(kept.some(([, text]) => text.includes('заметка'))).toBe(true)
      expect(kept.filter(([name, text]) => before.get(name) !== text)).toEqual([])
    },
    BUILD_TIMEOUT_MS,
  )

  /* Метки списков предзагрузки пакет нумерует сам. Одинаковые минификатор склеил бы в один вызов со списком одной из веток. */
  test(
    'импорт в двух ветках условия: у каждой свои стили',
    async () => {
      const part = (color: string): string =>
        `<template>\n  <i class="part">${color}</i>\n</template>\n\n<style>\n.part {\n  color: ${color};\n}\n</style>\n`
      const { dir } = await build(
        { runtime: 'node' },
        {
          'app/pages/index.vue':
            "<script setup lang=\"ts\">\nconst load = (isRed: boolean) => (isRed ? import('../parts/red.vue') : import('../parts/blue.vue'))\nconst part = shallowRef(await load(useRoute().hash === ''))\n</script>\n\n<template>\n  <component :is=\"part.default\" />\n</template>\n",
          'app/parts/red.vue': part('red'),
          'app/parts/blue.vue': part('blue'),
        },
      )
      const lists = [...(await scriptsOf(dir)).values()].flatMap((text) => text.match(/\bm\.f=\[[^\]]*\]/gu) ?? [])

      expect(lists.filter((list) => list.includes('/red.') && list.includes('/blue.'))).toHaveLength(1)
    },
    BUILD_TIMEOUT_MS,
  )
})

describe('проект со своими настройками', () => {
  test(
    'каждая главнее: пресет из nitro.config.ts, массивы дополняются, свой скан не склеивается с заводским',
    async () => {
      const scan = { globInclude: ['app/**/*.vue'] }
      const built = await start(
        await build(
          {
            server: false,
            runtime: 'node',
            config: {
              nitro: { imports: { autoImport: true }, compressPublicAssets: false, ignore: ['api/hidden.get.ts'] },
              icon: { clientBundle: { scan } },
              experimental: { layoutChunk: true },
              typescript: { tsConfig: { vueCompilerOptions: { checkUnknownComponents: false } } },
              vite: {
                build: { rolldownOptions: { output: { minifyInternalExports: true } } },
                vue: { features: { componentIdGenerator: 'filepath' } },
              },
            },
          },
          { 'nitro.config.ts': "export default { preset: 'node-server' }\n" },
        ),
      )

      /* Сборка прошла — `modules/**` пакета добавлен к своему `ignore`, а не заменён им. */
      expect(await outcome(built)).toEqual({
        preset: 'node-server',
        compressed: [],
        greet: { greet: 'function', env: 'object' },
        hidden: 404,
        scan,
        inline: GUARD_SCRIPTS,
        unknownComponents: false,
        unknownDirectives: true,
        layoutChunk: true,
        fullExportNames: false,
        /* `filepath`: номер — хеш одного пути, без текста страницы. */
        scope: new Bun.CryptoHasher('sha256').update('pages/login.vue').digest('hex').slice(0, 8),
      })
    },
    BUILD_TIMEOUT_MS,
  )
})
