import { mock } from 'bun:test'
import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type * as happyDom from '@happy-dom/global-registrator'
import type * as unimport from 'unimport'
import type * as vue from 'vue'

import { importProjectComponents, libraryComponent, linkComponents } from './components.ts'
import { type AutoImport, isNuxtRuntime, isProjectFile, readComponents, readImports } from './nuxt.ts'
import { type Compiler, compileSfc } from './sfc.ts'

/* The Nuxt runtime module in tests: by default every call fails with a hint. */
const RUNTIME = 'virtual:nuxt-stack/runtime'
/* What works in a test without a stub: the build cuts out page macros, definition wrappers return
   what was passed to them, and preloading is a request to a browser that does not exist. */
const BUILT_IN: Record<string, (value: unknown) => unknown> = {
  definePageMeta: () => {},
  useSeoMeta: () => {},
  preloadRouteComponents: () => {},
  defineNuxtPlugin: (plugin) => plugin,
  defineNuxtRouteMiddleware: (middleware) => middleware,
}

/* In the app the `$fetch` auto-import and `globalThis.$fetch` are one object, and code from node_modules uses the latter. */
function shareFetch(names: Readonly<Record<string, unknown>>): void {
  if ('$fetch' in names) Object.assign(globalThis, { $fetch: names.$fetch })
}

export interface ComponentPreloadOptions {
  /** Project root: `.nuxt`, `app/` and the dependencies are there. */
  root?: string
  /** Module with the project's stubs, path from the root: each of its exports is an auto-import replacing the one of the same name. */
  stubs?: string
  /** Directories whose auto-imports are given to plain `.ts` files under `app/`, in addition to libraries and stubs. */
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

/* Dependencies come from the project, when the preload is called: a static `import` would look for them
   in the package, and would load vue before the DOM. */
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
  /* A page in a browser always has an address: with `about:blank`, a client deriving its base URL from it fails on import. */
  if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
  /* happy-dom does not know it, and without it libraries (KaTeX) consider the page to lack a doctype. */
  if (!('compatMode' in document)) {
    Object.defineProperty(document, 'compatMode', { configurable: true, value: 'CSS1Compat' })
  }
  /* happy-dom and Bun do not have them, and in such a browser Nuxt uses a timer — same here. */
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
  /* runtime-dom remembers `document` on load: a static `import` in the preload is hoisted above the registration. */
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
 * Preload for `bun test` component tests: happy-dom and `.vue` compilation with auto-imports and the project's components from `.nuxt`,
 * as in the Nuxt build. Project hooks (Pinia, cleanup) go in its own preload after the call.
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
    /* Nuxt's `app/compat` is the browser's own functions: the name stays a global, and fake timers replace it. */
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
  /* A plain `.ts` sees no project directories beyond the named ones: otherwise the injected sign-in client would ride into every test. */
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
      /* Libraries get the runtime from here: Nuxt does not inject auto-imports into third-party code. An enumeration, not a copy: a mock
         applies to both modules. */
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
        /* Nuxt itself does not inject auto-imports into third-party components either. */
        if (path.includes('/node_modules/')) return { contents: code, loader: 'ts' }
        /* With a name ending in `.vue`, unimport would silently inject nothing from the script. */
        const injected = await vueImports.injectImports(code, `${path}.ts`)
        const linked = linkComponents(injected.code, components.project)
        return { contents: importProjectComponents(compiler, linked, components.project), loader: 'ts' }
      })
      /* All of the project's `.ts`, not only `app/`: test files name `#components` too. */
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

/** Mocks Nuxt runtime calls (`useRoute`, `$fetch`, `useToast` …). Mocks accumulate; call before render. */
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
