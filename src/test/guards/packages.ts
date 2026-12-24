import { createHash } from 'node:crypto'

import packageJson from '../../../package.json' with { type: 'json' }
import { UPSTREAM_BUN_ENTRY } from '../../server/upstream.ts'
import { at, type Checkout, list, record } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { runtimeImports } from './imports.ts'

/* Состояние этих библиотек — provide/inject по `Symbol` и модульные переменные, свои у каждой копии пакета. */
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

/** Записи `bun.lock`: ключ (`vue` или `<родитель>/vue`) → версия. */
function lockedVersions(project: Checkout): Map<string, string> {
  return new Map(
    Object.entries(record(at(project.jsonc('bun.lock'), 'packages'))).map(([key, entry]) => {
      const spec = String(list(entry)[0])
      return [key, spec.slice(spec.lastIndexOf('@') + 1)]
    }),
  )
}

/** Ключи вложенных копий `<родитель>/<пакет>` другой версии, чем у корневого пакета. */
function foreignCopies(versions: Map<string, string>, name: string): string[] {
  return [...versions.keys()].filter((key) => {
    if (!key.endsWith(`/${name}`) || versions.get(key) === versions.get(name)) return false
    /* `@ai-sdk/vue` — не вложенный `vue`, а свой пакет: слева от имени стоит scope. */
    return !/(?:^|\/)@[^/]+$/u.test(key.slice(0, -name.length - 1))
  })
}

/**
 * Одна версия на клиент у библиотек с контекстом Vue. Вторая копия собирается без ошибок и проходит typecheck, а в браузере часть
 * компонентов не видит контекста другой: пропадают заголовки окон, теряются запросы. Дубль самого `vue` роняет и сервер: Nitro копирует
 * вложенную копию не целиком. `except` — ключ `bun.lock` (`radix-vue/@floating-ui/vue`) и почему его контекст с приложением не общий.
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
 * Одна версия Tiptap и ядра ProseMirror. Ключи плагинов и `instanceof` по узлам работают в пределах одного экземпляра пакета, поэтому
 * вторая копия ломает редактор в браузере: на вставке, упоминании или таблице.
 */
export const editorSingletonsGuard = defineGuard('Редактор', (project) => ({
  'в bun.lock одна версия Tiptap и каждого пакета ядра ProseMirror'() {
    const versions = lockedVersions(project)
    const versionsOf = (name: RegExp): string[] => [
      ...new Set([...versions].filter(([key]) => name.test(key)).map(([, version]) => version)),
    ]
    /* `@tiptap/y-tiptap` версионируется отдельно. */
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
 * Сборка sharp под musl. Зависимости ставит glibc, а образ — alpine: необязательные musl-пакеты на glibc не ставятся, и под падает на
 * старте. Прямые зависимости ставит любой хост, а версии обязаны совпасть с теми, что ждёт установленный sharp.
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
 * Точный пин pg-boss. Версию схемы БД задаёт установленный пакет, и обновляет её мигратор: с диапазоном схема прода сменилась бы от
 * простого `bun install`.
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

/** Где проект просит другой Playwright: в корне или в своих пакетах. */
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
 * Один Chromium у всех. Версию браузера задаёт Playwright: с другой версией проект проверяет себя не в том браузере, что соседи, а в дорожке
 * такого браузера может не быть вовсе. Меняет её этот пакет, проект — вслед за ним. `except` — `package.json` и почему ему нужен свой.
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
 * Вход сервера из этого пакета повторяет вход пресета `bun` из Nitro со своими отличиями и о правке оригинала сам не узнает.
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

/* Не пакеты: `#…` — виртуальные модули, `~`, `@/` — алиасы, `.`, `/` — пути. */
const NOT_A_PACKAGE = /^(?:#|~|@\/|@@\/|\.|\/|node:|bun$|bun:)/u

/**
 * Каждый импортируемый пакет объявлен в package.json. Чужой транзитивный пакет импортируется и без объявления, но его версию выбирает
 * кто-то другой: бамп соседа тихо сменит мажор или уберёт пакет совсем.
 */
export const declaredImportsGuard = defineGuard('Импорты пакетов', (project) => ({
  'ни один пакет не объявлен дважды'() {
    /* Которая из двух версий встанет, решает порядок разбора. */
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
