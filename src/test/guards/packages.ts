import { createHash } from 'node:crypto'

import packageJson from '../../../package.json' with { type: 'json' }
import { UPSTREAM_BUN_ENTRY } from '../../server/upstream.ts'
import { at, type Checkout, list, record } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { runtimeImports } from './imports.ts'

/* The state of these libraries is provide/inject by `Symbol` and module variables, separate in each copy of the package. */
const VUE_CONTEXT = [
  'vue',
  '@vue/runtime-core',
  '@vue/runtime-dom',
  '@vue/reactivity',
  'vue-router',
  'pinia',
  'nuxt',
  '@nuxt/ui',
  'reka-ui',
  'vaul-vue',
  '@floating-ui/vue',
  '@unhead/vue',
  '@tanstack/vue-query',
  '@tanstack/vue-table',
  '@tanstack/vue-virtual',
  '@tiptap/vue-3',
]

/** `bun.lock` entries: key (`vue` or `<parent>/vue`) → version. */
function lockedVersions(project: Checkout): Map<string, string> {
  return new Map(
    Object.entries(record(at(project.jsonc('bun.lock'), 'packages'))).map(([key, entry]) => {
      const spec = String(list(entry)[0])
      return [key, spec.slice(spec.lastIndexOf('@') + 1)]
    }),
  )
}

/**
 * The entry of a package from GitHub names its commit twice: `…github:owner/name#1f2e3d4` and `owner-name-1f2e3d4`, the archive with its checksum. After an edit
 * by hand they differ, and `bun install`, with `--frozen-lockfile` too, installs the former archive and says nothing: the checks and the release then run on
 * the old code.
 */
export const lockedCommitsGuard = defineGuard('Commits in bun.lock', (project) => ({
  /* Checks that install a candidate by themselves stay green, and the image is built from the lock file: of another commit, or not at all. */
  'every dependency is locked as package.json asks for it'() {
    return Object.entries(record(at(project.jsonc('bun.lock'), 'workspaces'))).flatMap(([directory, workspace]) => {
      const file = directory === '' ? 'package.json' : `${directory}/package.json`
      const manifest = project.json(file)
      return ['dependencies', 'devDependencies'].flatMap((section) => {
        const [asked, locked] = [manifest, workspace].map((side) => record(at(side, section)))
        return [...new Set([...Object.keys(asked!), ...Object.keys(locked!)])]
          .filter((name) => asked![name] !== locked![name])
          .map((name) => {
            const [wanted, held] = [asked, locked].map((side) => (name in side! ? String(side![name]) : 'nothing'))
            return `${file}: ${name} is ${wanted}, bun.lock holds ${held} — run bun install and commit both files`
          })
      })
    })
  },
  'the archive is of the commit the entry names'() {
    return Object.entries(record(at(project.jsonc('bun.lock'), 'packages'))).flatMap(([key, entry]) => {
      const parts = list(entry).map(String)
      const commit = /@github:[^#]+#(?<commit>\w+)$/u.exec(parts[0] ?? '')?.groups?.commit
      const archive = parts.find((part) => /^[\w.-]+-[\da-f]{7,40}$/u.test(part))
      if (commit === undefined || archive === undefined || archive.endsWith(`-${commit}`)) return []
      return [
        `bun.lock: ${key} is ${commit}, but the archive is ${archive} — edit package.json only and run bun install`,
      ]
    })
  },
}))

/** Keys of nested copies `<parent>/<package>` whose version differs from that of the root package. */
function foreignCopies(versions: Map<string, string>, name: string): string[] {
  return [...versions.keys()].filter((key) => {
    if (!key.endsWith(`/${name}`) || versions.get(key) === versions.get(name)) return false
    /* `@ai-sdk/vue` is not a nested `vue` but a package of its own: left of the name is a scope. */
    return !/(?:^|\/)@[^/]+$/u.test(key.slice(0, -name.length - 1))
  })
}

/**
 * One version on the client for libraries with Vue context. A second copy builds without errors and
 * passes typecheck, but in the browser some components do not see the other copy's context: window titles
 * disappear, requests get lost. A duplicate of `vue` itself also crashes the server: Nitro copies
 * the nested copy incompletely. `except`: a `bun.lock` key (`radix-vue/@floating-ui/vue`) and why its
 * context is not shared with the app.
 */
export const vueSingletonsGuard = defineGuard(
  'Библиотеки с контекстом Vue',
  (project, { except = {} }: { except?: Exceptions } = {}) => ({
    'в bun.lock одна версия каждой'() {
      const versions = lockedVersions(project)
      if (!versions.has('vue')) return ['bun.lock: нет vue — проверять нечего']
      return VUE_CONTEXT.filter((name) => versions.has(name)).flatMap((name) =>
        foreignCopies(versions, name)
          .filter((key) => !(key in except))
          .map(
            (key) =>
              `bun.lock: ${key} ${versions.get(key)}, а ${name} ${versions.get(name)} — выровняйте корневую версию на ту, что ждёт пакет`,
          ),
      )
    },
    'исключения ещё нужны'() {
      const versions = lockedVersions(project)
      return staleExceptions(
        except,
        VUE_CONTEXT.flatMap((name) => foreignCopies(versions, name)),
      )
    },
  }),
)

/**
 * One version of Tiptap and of the ProseMirror core. Plugin keys and `instanceof` on nodes work within
 * a single package instance, so a second copy breaks the editor in the browser: on paste, mention or table.
 */
export const editorSingletonsGuard = defineGuard('Редактор', (project) => ({
  'в bun.lock одна версия Tiptap и каждого пакета ядра ProseMirror'() {
    const versions = lockedVersions(project)
    const versionsOf = (name: RegExp): string[] => [
      ...new Set([...versions].filter(([key]) => name.test(key)).map(([, version]) => version)),
    ]
    /* `@tiptap/y-tiptap` is versioned separately. */
    const families: [string, RegExp][] = [
      ['@tiptap/*', /(?:^|\/)@tiptap\/(?!y-tiptap$)[^/]+$/u],
      ...['model', 'state', 'transform', 'view'].map((part): [string, RegExp] => [
        `prosemirror-${part}`,
        new RegExp(`(?:^|/)prosemirror-${part}$`, 'u'),
      ]),
    ]
    return families.flatMap(([name, pattern]) => {
      const found = versionsOf(pattern)
      return found.length > 1
        ? [`bun.lock: ${name} сразу в версиях ${found.join(', ')} — переустановите семейство одним резолвом`]
        : []
    })
  },
}))

/**
 * The sharp build for musl. Dependencies are installed under glibc, but the image is alpine:
 * optional musl packages are not installed on glibc, and the pod crashes on startup.
 * Direct dependencies are installed by any host, and their versions must match the ones
 * the installed sharp expects.
 */
export const sharpMuslGuard = defineGuard('sharp в образе на alpine', (project) => ({
  'musl-сборки объявлены прямыми зависимостями нужных версий'() {
    const own = record(at(project.json('package.json'), 'dependencies'))
    if (!('sharp' in own)) return []
    const optional = record(at(project.json('node_modules/sharp/package.json'), 'optionalDependencies'))
    const musl = Object.entries(optional).filter(([name]) => name.endsWith('linuxmusl-x64'))
    if (musl.length === 0) return ['node_modules/sharp: нет пакетов linuxmusl-x64 — sharp сменил раскладку, гард слеп']
    return musl
      .filter(([name, version]) => own[name] !== version)
      .map(
        ([name, version]) =>
          `package.json: dependencies["${name}"] = ${String(own[name])}, а sharp ждёт ${String(version)}`,
      )
  },
}))

/**
 * Exact pg-boss pin. The installed package sets the DB schema version, and its migrator updates the schema: with a range, a plain
 * `bun install` would change the production schema.
 */
export const pgBossPinGuard = defineGuard('pg-boss', (project) => ({
  'версия точная и установлена именно она'() {
    const pin = project.dependencies()['pg-boss']
    if (pin === undefined) return []
    if (!/^\d+\.\d+\.\d+$/u.test(pin)) return [`package.json: pg-boss ${pin} — нужна точная версия без диапазона`]
    const installed = at(project.json('node_modules/pg-boss/package.json'), 'version')
    return installed === pin
      ? []
      : [`node_modules: pg-boss ${String(installed)}, а в package.json ${pin} — bun install`]
  },
}))

const PLAYWRIGHT = packageJson.devDependencies['playwright-core']

/** Where the project asks for a different Playwright: at the root or in its own packages. */
function foreignPlaywright(project: Checkout): { file: string; name: string; version: string }[] {
  return project.files('**/package.json').flatMap((file) => {
    const manifest = project.json(file)
    return ['dependencies', 'devDependencies']
      .flatMap((section) => Object.entries(record(at(manifest, section))))
      .filter(([name, version]) => /^(?:@playwright\/test|playwright(?:-core)?)$/u.test(name) && version !== PLAYWRIGHT)
      .map(([name, version]) => ({ file, name, version: String(version) }))
  })
}

/**
 * One Chromium for everyone. Playwright sets the browser version: with a different version
 * a project tests itself in a different browser than its neighbors do, and the lane may not have
 * such a browser at all. This package changes it, the project follows.
 * `except` maps a `package.json` to why it needs its own version.
 */
export const playwrightGuard = defineGuard(
  'Браузер тестов',
  (project, { except = {} }: { except?: Exceptions } = {}) => ({
    'Playwright ровно той версии, что у nuxt-stack': () =>
      foreignPlaywright(project)
        .filter(({ file }) => !(file in except))
        .map(({ file, name, version }) => `${file}: ${name} ${version} — нужна ${PLAYWRIGHT}`),
    'исключения ещё нужны': () =>
      staleExceptions(
        except,
        foreignPlaywright(project).map(({ file }) => file),
      ),
  }),
)

/**
 * The server entry from this package repeats the entry of the `bun` preset in Nitro,
 * with its own differences, and will not learn on its own that the original was changed.
 */
export const nitroEntryGuard = defineGuard('Вход Nitro', (project) => ({
  'установлен Nitro, с входом которого сверен nuxt-stack'() {
    const { nitroVersion, path, sha256 } = UPSTREAM_BUN_ENTRY
    const actual = createHash('sha256')
      .update(project.text(`node_modules/nitro/${path}`))
      .digest('hex')
    if (actual === sha256) return []
    const installed = String(at(project.json('node_modules/nitro/package.json'), 'version'))
    return [
      `nitro ${installed}: вход пресета bun изменился с ${nitroVersion} — обновите @mttzzz/nuxt-stack до версии, сверенной с ним, или верните nitro ${nitroVersion}`,
    ]
  },
}))

/* Not packages: `#…` are virtual modules, `~`, `@/` are aliases, `.`, `/` are paths. */
const NOT_A_PACKAGE = /^(?:#|~|@\/|@@\/|\.|\/|node:|bun$|bun:)/u

/**
 * Every imported package is declared in package.json. Someone else's transitive package can be imported without a declaration too, but then
 * someone else chooses its version: a neighbor's bump silently changes the major or removes the package altogether.
 */
export const declaredImportsGuard = defineGuard('Импорты пакетов', (project) => ({
  'ни один пакет не объявлен дважды'() {
    /* Which of the two versions gets installed is decided by the resolution order. */
    const manifest = project.json('package.json')
    const own = record(at(manifest, 'dependencies'))
    return Object.keys(record(at(manifest, 'devDependencies')))
      .filter((name) => name in own)
      .map((name) => `package.json: ${name} и в dependencies, и в devDependencies`)
  },
  'каждый импортируемый пакет объявлен'() {
    const declared = project.dependencies()
    const files = project.files('{app,server,shared,modules,scripts,test}/**/*.{ts,mts,js,mjs,vue}')
    if (files.length === 0) return ['не найдено ни одного исходника — гард запущен не в корне проекта']
    const missing = [...files, ...project.files('*.{ts,mts,js,mjs}')].flatMap((file) =>
      runtimeImports(project, file)
        .filter((specifier) => !NOT_A_PACKAGE.test(specifier))
        .map((specifier) => specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/'))
        .filter((name) => !(name in declared))
        .map((name) => `${file}: пакет ${name} не объявлен в package.json`),
    )
    return [...new Set(missing)]
  },
}))
