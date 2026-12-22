import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import type * as BunRuntime from 'bun'

import { readSource, readVueSource, type Source } from './source.ts'

/* Тип назван явно: у потребителя глобал `Bun` без него может быть не объявлен. */
const { JSONC, TOML, YAML }: typeof BunRuntime = Bun

/** Чекаут проекта, который проверяют гарды. Пути — от корня. */
export interface Checkout {
  root: string
  exists: (file: string) => boolean
  text: (file: string) => string
  /** Код без комментариев; у `.vue` — только скрипты. */
  source: (file: string) => Source
  json: (file: string) => unknown
  /** JSON с комментариями и висячими запятыми, как `bun.lock`. */
  jsonc: (file: string) => unknown
  toml: (file: string) => unknown
  yaml: (file: string) => unknown
  /** Файлы по глобу, по алфавиту. */
  files: (pattern: string) => string[]
  /** Весь код проекта: зависимости, сборка и каталоги с точки не входят. */
  codeFiles: () => string[]
  /** Версии из `dependencies` и `devDependencies`. */
  dependencies: () => Record<string, string>
  /** Настоящий `nuxt.config.ts` объектом, а не текстом. */
  nuxtConfig: () => Promise<unknown>
}

const CODE = '*.{ts,mts,cts,js,mjs,cjs,vue}'

/** Значение по пути `app.migrations.enabled`; путь оборвался — `undefined`. */
export function at(value: unknown, path: string): unknown {
  let current = value
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = Reflect.get(current, key)
  }
  return current
}

/** Строка по пути или пусто. */
export function textAt(value: unknown, path: string): string {
  const found = at(value, path)
  return typeof found === 'string' ? found : ''
}

/** Объект или пусто: у YAML и JSON форму никто не обещал. */
export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {}
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** Подключён ли этот пакет модулем — значит, действуют его заводские настройки. */
export function usesStack(nuxtConfig: unknown): boolean {
  return list(at(nuxtConfig, 'modules')).some((entry) => [entry, list(entry)[0]].includes('@mttzzz/nuxt-stack'))
}

const checkouts = new Map<string, Checkout>()

/* Файлы сервера читает десяток гардов, поэтому чекаут и разобранные исходники — одни на процесс. */
export function checkout(root: string): Checkout {
  const known = checkouts.get(root)
  if (known !== undefined) return known

  const texts = new Map<string, string>()
  const sources = new Map<string, Source>()

  const text = (file: string): string => {
    let content = texts.get(file)
    if (content === undefined) {
      if (!existsSync(join(root, file))) throw new Error(`${file}: файла нет`)
      content = readFileSync(join(root, file), 'utf8')
      texts.set(file, content)
    }
    return content
  }

  /* Не `Bun.Glob`: шаблон со `/` внутри фигурных скобок у него молча ничего не находит. */
  const files = (pattern: string): string[] =>
    globSync(pattern, { cwd: root, exclude: (path) => path.includes('node_modules') })
      .filter((file) => statSync(join(root, file)).isFile())
      .toSorted()

  const project: Checkout = {
    root,
    exists: (file) => existsSync(join(root, file)),
    text,
    source(file) {
      let source = sources.get(file)
      if (source === undefined) {
        source = file.endsWith('.vue') ? readVueSource(text(file)) : readSource(text(file))
        sources.set(file, source)
      }
      return source
    },
    json: (file) => JSON.parse(text(file)) as unknown,
    jsonc: (file) => JSONC.parse(text(file)),
    toml: (file) => TOML.parse(text(file)),
    yaml: (file) => YAML.parse(text(file)),
    files,
    codeFiles() {
      const directories = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !/^(?:\.|node_modules$|dist$)/u.test(entry.name))
        .map(({ name }) => name)
      return [...files(CODE), ...directories.flatMap((name) => files(`${name}/**/${CODE}`))]
    },
    dependencies() {
      const manifest = project.json('package.json')
      const all: Record<string, string> = {}
      for (const section of ['dependencies', 'devDependencies']) {
        for (const [name, version] of Object.entries(record(at(manifest, section)))) all[name] = String(version)
      }
      return all
    },
    async nuxtConfig() {
      /* `defineNuxtConfig` — глобал Nuxt; здесь он тождество и должен появиться раньше, чем загрузится конфиг. */
      Object.assign(globalThis, { defineNuxtConfig: (config: unknown) => config })
      const { default: config }: { default: unknown } = await import(join(root, 'nuxt.config.ts'))
      return config
    },
  }
  checkouts.set(root, project)
  return project
}
