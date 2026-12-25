import { mock } from 'bun:test'
import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type * as happyDom from '@happy-dom/global-registrator'
import type * as unimport from 'unimport'
import type * as vue from 'vue'

import { importProjectComponents, libraryComponent, linkComponents } from './components.ts'
import { type AutoImport, isNuxtRuntime, isProjectFile, readComponents, readImports } from './nuxt.ts'
import { type Compiler, compileSfc } from './sfc.ts'

/* Модуль рантайма Nuxt в тестах: по умолчанию каждый вызов падает с подсказкой. */
const RUNTIME = 'virtual:nuxt-stack/runtime'
/* Что в тесте работает без заглушки: макросы страницы сборка вырезает, обёртки объявления отдают то, что в них передали, а предзагрузка —
   просьба к браузеру, которого нет. */
const BUILT_IN: Record<string, (value: unknown) => unknown> = {
  definePageMeta: () => {},
  useSeoMeta: () => {},
  preloadRouteComponents: () => {},
  defineNuxtPlugin: (plugin) => plugin,
  defineNuxtRouteMiddleware: (middleware) => middleware,
}

/* В приложении авто-импорт `$fetch` и `globalThis.$fetch` — один объект, а код из node_modules берёт второй. */
function shareFetch(names: Readonly<Record<string, unknown>>): void {
  if ('$fetch' in names) Object.assign(globalThis, { $fetch: names.$fetch })
}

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

async function registerDom(root: string): Promise<typeof vue> {
  const { GlobalRegistrator } = await fromProject<typeof happyDom>(root, '@happy-dom/global-registrator')
  /* У страницы в браузере всегда есть адрес: с `about:blank` клиент, берущий от него базовый URL, падает на импорте. */
  if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
  /* happy-dom его не знает, а библиотеки (KaTeX) без него считают страницу без doctype. */
  if (!('compatMode' in document)) {
    Object.defineProperty(document, 'compatMode', { configurable: true, value: 'CSS1Compat' })
  }
  /* В happy-dom и Bun их нет, а Nuxt в таком браузере берёт таймер — так же и здесь. */
  if (!('requestIdleCallback' in globalThis)) {
    Object.assign(globalThis, {
      requestIdleCallback: (callback: IdleRequestCallback) => {
        const start = Date.now()
        return setTimeout(
          () => callback({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (Date.now() - start)) }),
          1,
        )
      },
      cancelIdleCallback: (id: Parameters<typeof clearTimeout>[0]) => clearTimeout(id),
    })
  }
  /* runtime-dom запоминает `document` при загрузке: статический `import` в прелоаде поднимается выше регистрации. */
  const loaded = await fromProject<typeof vue>(root, 'vue')
  try {
    loaded.render(loaded.h('div'), document.createElement('div'))
  } catch (cause) {
    throw new Error(
      'vue загружен раньше DOM: в прелоаде берите vue, pinia и testing-library через `await import()` после componentPreload()',
      { cause },
    )
  }
  return loaded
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
  const projectVue = await registerDom(projectRoot)
  const compiler: Compiler = await fromProject(projectRoot, 'vue/compiler-sfc', 'vue')
  const { createUnimport } = await fromProject<typeof unimport>(projectRoot, 'unimport')

  const stubsPath = stubs === undefined ? undefined : resolve(projectRoot, stubs)
  const stubsModule: Record<string, unknown> = stubsPath === undefined ? {} : await import(stubsPath)
  const stubbed = Object.keys(stubsModule)
  shareFetch(stubsModule)
  const pristine: Record<string, unknown> = {}
  const imports: AutoImport[] = []
  for (const item of readImports(projectRoot)) {
    /* `app/compat` Nuxt — функции самого браузера: имя остаётся глобалом, и поддельные таймеры его подменяют. */
    if (stubbed.includes(item.as) || item.from.includes('/nuxt/dist/app/compat/')) continue
    if (!isNuxtRuntime(projectRoot, item.from)) {
      imports.push(item)
      continue
    }
    pristine[item.as] = BUILT_IN[item.as] ?? notStubbed(item.as)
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

  const appDirectory = `${join(projectRoot, 'app')}/`
  Bun.plugin({
    name: 'nuxt-stack-component',
    setup(build) {
      build.module(RUNTIME, () => ({ exports: pristine, loader: 'object' }))
      /* Библиотеки берут рантайм отсюда: авто-импортов чужому коду Nuxt не подставляет. Перечисление, а не копия: подмена действует на оба
         модуля. */
      build.module('nuxt/app', () => ({
        contents: [RUNTIME, stubsPath]
          .filter((from) => from !== undefined)
          .map((from) => `export * from ${JSON.stringify(from)}`)
          .join('\n'),
        loader: 'js',
      }))
      build.module('#components', () => ({
        exports: Object.fromEntries(components.library.map((name) => [name, libraryComponent(projectVue, name)])),
        loader: 'object',
      }))
      build.onLoad({ filter: /\.vue$/u }, async ({ path }) => {
        const code = compileSfc(compiler, path, await Bun.file(path).text())
        /* Чужим компонентам авто-импорты не подставляет и сам Nuxt. */
        if (path.includes('/node_modules/')) return { contents: code, loader: 'ts' }
        /* С именем на `.vue` unimport молча не подставил бы ничего из скрипта. */
        const injected = await vueImports.injectImports(code, `${path}.ts`)
        const linked = linkComponents(injected.code, components.project)
        return { contents: importProjectComponents(compiler, linked, components.project), loader: 'ts' }
      })
      /* Все `.ts` проекта, не только `app/`: `#components` называют и файлы тестов. */
      build.onLoad(
        { filter: new RegExp(`^${RegExp.escape(projectRoot)}/(?!.*node_modules/).+\\.ts$`, 'u') },
        async ({ path }) => {
          let code = await Bun.file(path).text()
          if (path.startsWith(appDirectory)) ({ code } = await tsImports.injectImports(code, path))
          return { contents: importProjectComponents(compiler, code, components.project), loader: 'ts' }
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
  shareFetch(overrides)
  void mock.module(RUNTIME, () => ({ ...pristine, ...active }))
}
