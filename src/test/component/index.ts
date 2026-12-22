import { mock } from 'bun:test'
import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type * as happyDom from '@happy-dom/global-registrator'
import type * as unimport from 'unimport'
import type * as vue from 'vue'

import { type AutoImport, isNuxtRuntime, isProjectFile, readComponents, readImports } from './nuxt.ts'
import { type Compiler, compileSfc, linkComponents } from './sfc.ts'

/* Модуль рантайма Nuxt в тестах: по умолчанию каждый вызов падает с подсказкой. */
const RUNTIME = 'virtual:nuxt-stack/runtime'
/* Макросы страницы: сборка их вырезает, в тесте они ничего не делают. */
const MACROS: Record<string, true> = { definePageMeta: true, useSeoMeta: true }

export interface ComponentPreloadOptions {
  /** Корень проекта: там `.nuxt`, `app/` и зависимости. */
  root?: string
  /** Модуль с заглушками проекта, путь от корня: каждый его экспорт — авто-импорт вместо одноимённого. */
  stubs?: string
  /** Каталоги, чьи авто-импорты получают обычные `.ts` под `app/`, сверх библиотек и заглушек. */
  tsDirs?: readonly string[]
}

interface Runtime {
  pristine: Record<string, unknown>
  active: Record<string, unknown>
}

let runtime: Runtime | undefined

function notStubbed(name: string): () => never {
  return () => {
    throw new Error(
      `${name} не заглушён: mockNuxtRuntime({ ${name}: … }) из @mttzzz/nuxt-stack/test/component до рендера`,
    )
  }
}

/* Зависимости берём у проекта, когда прелоад зовут: статический `import` искал бы их у пакета, а vue загрузил бы раньше DOM. */
async function fromProject<Loaded>(root: string, specifier: string, name = specifier): Promise<Loaded> {
  let path: string
  try {
    path = Bun.resolveSync(specifier, root)
  } catch (cause) {
    throw new Error(`Компонентным тестам нужен пакет «${name}» в самом проекте: bun add -d ${name}`, { cause })
  }
  const loaded: Loaded = await import(path)
  return loaded
}

async function registerDom(root: string): Promise<void> {
  const { GlobalRegistrator } = await fromProject<typeof happyDom>(root, '@happy-dom/global-registrator')
  if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
  /* happy-dom его не знает, а библиотеки (KaTeX) без него считают страницу без doctype. */
  if (!('compatMode' in document)) {
    Object.defineProperty(document, 'compatMode', { configurable: true, value: 'CSS1Compat' })
  }
  /* runtime-dom запоминает `document` при загрузке: статический `import` в прелоаде поднимается выше регистрации. */
  const { h, render } = await fromProject<typeof vue>(root, 'vue')
  try {
    render(h('div'), document.createElement('div'))
  } catch (cause) {
    throw new Error(
      'vue загружен раньше DOM: в прелоаде берите vue, pinia и testing-library через `await import()` после componentPreload()',
      { cause },
    )
  }
}

/**
 * Прелоад компонентных тестов `bun test`: happy-dom и компиляция `.vue` с авто-импортами и компонентами проекта из `.nuxt`, как в
 * сборке Nuxt. Хуки проекта (Pinia, cleanup) — в его прелоаде после вызова.
 */
export async function componentPreload({
  root = process.cwd(),
  stubs,
  tsDirs = ['shared/utils'],
}: ComponentPreloadOptions = {}): Promise<void> {
  const projectRoot = realpathSync(root)
  await registerDom(projectRoot)
  const compiler: Compiler = await fromProject(projectRoot, 'vue/compiler-sfc', 'vue')
  const { createUnimport } = await fromProject<typeof unimport>(projectRoot, 'unimport')

  const stubsPath = stubs === undefined ? undefined : resolve(projectRoot, stubs)
  const stubsModule: Record<string, unknown> = stubsPath === undefined ? {} : await import(stubsPath)
  const stubbed = Object.keys(stubsModule)
  const pristine: Record<string, unknown> = {}
  const imports: AutoImport[] = []
  for (const item of readImports(projectRoot)) {
    if (stubbed.includes(item.as)) continue
    if (!isNuxtRuntime(projectRoot, item.from)) {
      imports.push(item)
      continue
    }
    pristine[item.as] = item.as in MACROS ? () => {} : notStubbed(item.as)
    imports.push({ name: item.as, as: item.as, from: RUNTIME })
  }
  if (stubsPath !== undefined) imports.push(...stubbed.map((name) => ({ name, as: name, from: stubsPath })))
  runtime = { pristine, active: {} }

  const components = readComponents(projectRoot)
  const vueImports = createUnimport({ imports, addons: { vueTemplate: true }, parser: 'oxc', injectAtEnd: true })
  /* Обычный `.ts` не видит своих каталогов сверх названных: иначе подставленный клиент входа ехал бы в каждый тест. */
  const visible = tsDirs.map((directory) => `${join(projectRoot, directory)}/`)
  const tsImports = createUnimport({
    imports: imports.filter(
      ({ from }) =>
        from === stubsPath || !isProjectFile(from) || visible.some((directory) => from.startsWith(directory)),
    ),
    parser: 'oxc',
    injectAtEnd: true,
  })

  Bun.plugin({
    name: 'nuxt-stack-component',
    setup(build) {
      build.module(RUNTIME, () => ({ exports: pristine, loader: 'object' }))
      build.onLoad({ filter: /\.vue$/u }, async ({ path }) => {
        const code = compileSfc(compiler, path, await Bun.file(path).text())
        /* Чужим компонентам авто-импорты не подставляет и сам Nuxt. */
        if (path.includes('/node_modules/')) return { contents: code, loader: 'ts' }
        /* С именем на `.vue` unimport молча не подставил бы ничего из скрипта. */
        const injected = await vueImports.injectImports(code, `${path}.ts`)
        return { contents: linkComponents(injected.code, components), loader: 'ts' }
      })
      build.onLoad(
        { filter: new RegExp(`^${RegExp.escape(join(projectRoot, 'app'))}/.+\\.ts$`, 'u') },
        async ({ path }) => {
          const injected = await tsImports.injectImports(await Bun.file(path).text(), path)
          return { contents: injected.code, loader: 'ts' }
        },
      )
    },
  })
}

/** Подменяет вызовы рантайма Nuxt (`useRoute`, `$fetch`, `useToast` …). Подмены копятся; зовётся до рендера. */
export function mockNuxtRuntime(overrides: Readonly<Record<string, unknown>>): void {
  if (runtime === undefined)
    throw new Error('mockNuxtRuntime() без componentPreload(): прелоад компонентов не подключён')
  const { pristine, active } = runtime
  const unknown = Object.keys(overrides).filter((name) => !(name in pristine))
  if (unknown.length > 0) {
    throw new Error(`Это не авто-импорт рантайма Nuxt (или его даёт файл stubs проекта): ${unknown.join(', ')}`)
  }
  Object.assign(active, overrides)
  void mock.module(RUNTIME, () => ({ ...pristine, ...active }))
}
