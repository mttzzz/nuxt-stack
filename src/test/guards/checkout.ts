import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import type * as BunRuntime from 'bun'

import { readSource, readVueSource, type Source } from './source.ts'

/* The type is named explicitly: without it the `Bun` global may be undeclared in a consumer project. */
const { JSONC, TOML, YAML }: typeof BunRuntime = Bun

/** The project checkout that the guards check. Paths are relative to the root. */
export interface Checkout {
  root: string
  exists: (file: string) => boolean
  text: (file: string) => string
  /** Code without comments; for `.vue`, only the scripts. */
  source: (file: string) => Source
  json: (file: string) => unknown
  /** JSON with comments and trailing commas, like `bun.lock`. */
  jsonc: (file: string) => unknown
  toml: (file: string) => unknown
  yaml: (file: string) => unknown
  /** Files by glob, in alphabetical order. */
  files: (pattern: string) => string[]
  /** All project code: dependencies, the build and dot directories are not included. */
  codeFiles: () => string[]
  /** Versions from `dependencies` and `devDependencies`. */
  dependencies: () => Record<string, string>
  /** The real `nuxt.config.ts` as an object, not as text. */
  nuxtConfig: () => Promise<unknown>
}

const CODE = '*.{ts,mts,cts,js,mjs,cjs,vue}'

/** The value at a path like `app.migrations.enabled`; `undefined` if the path breaks off. */
export function at(value: unknown, path: string): unknown {
  let current = value
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = Reflect.get(current, key)
  }
  return current
}

/** The string at the path, or empty. */
export function textAt(value: unknown, path: string): string {
  const found = at(value, path)
  return typeof found === 'string' ? found : ''
}

/** An object or empty: nobody promised a shape for YAML and JSON. */
export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {}
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** Whether this package is registered as a module, which means its factory settings apply. */
export function usesStack(nuxtConfig: unknown): boolean {
  return list(at(nuxtConfig, 'modules')).some((entry) => [entry, list(entry)[0]].includes('@mttzzz/nuxt-stack'))
}

const checkouts = new Map<string, Checkout>()

/* About a dozen guards read the server files, so the checkout and the parsed sources are one per process. */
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

  /* Not `Bun.Glob`: with it, a pattern with `/` inside curly braces silently finds nothing. */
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
      /* `defineNuxtConfig` is a Nuxt global; here it is an identity function and must exist before the config is loaded. */
      Object.assign(globalThis, { defineNuxtConfig: (config: unknown) => config })
      const { default: config }: { default: unknown } = await import(join(root, 'nuxt.config.ts'))
      return config
    },
  }
  checkouts.set(root, project)
  return project
}
