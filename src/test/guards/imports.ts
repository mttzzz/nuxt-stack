import { posix } from 'node:path'

import type { Transpiler } from 'bun'

import type { Checkout } from './checkout.ts'

/* Алиасы Nuxt: `~~`, `@@` — корень, `~`, `@` — app/. */
const ALIASES: readonly (readonly [prefix: string, directory: string])[] = [
  ['~~/', ''],
  ['@@/', ''],
  ['~/', 'app/'],
  ['@/', 'app/'],
  ['#server/', 'server/'],
  ['#shared/', 'shared/'],
]

/** Путь от корня проекта, на который указывает спецификатор; у пакетов и у выхода за корень — `undefined`. */
export function resolveSpecifier(importer: string, specifier: string): string | undefined {
  const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix))
  if (alias !== undefined) return posix.normalize(alias[1] + specifier.slice(alias[0].length))
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined
  const target = posix.join(posix.dirname(importer), specifier)
  return target.startsWith('../') ? undefined : target
}

/** Файл, который загрузится по пути без расширения. */
export function resolveFile(project: Checkout, path: string): string | undefined {
  const candidates = ['.ts', '.vue', '.js', '.mjs', '/index.ts'].map((ending) => path + ending)
  const isFile = /\.(?:[cm]?[jt]s|vue|json)$/u.test(path)
  return (isFile ? [path] : candidates).find((candidate) => project.exists(candidate))
}

/** Импорты, которые исполнит Bun: типовые он стирает, а текст в строках и комментариях за импорт не принимает. */
export function runtimeImports(project: Checkout, file: string): string[] {
  const transpiler: Transpiler = new Bun.Transpiler({ loader: 'ts' })
  /* Строку `#!` транспилятор не принимает. */
  const { code } = project.source(file)
  return transpiler.scanImports(code.replace(/^#![^\n]*/u, '')).map(({ path }) => path)
}

const REEXPORTS = /\bexport\s*\{(?<names>[^}]*)\}\s*from\s*(?<quote>["'])(?<specifier>[^"'\n]+)\k<quote>/gu

/** Файл проекта по спецификатору из `importer`; пакеты и виртуальные модули — `undefined`. */
function importedFile(project: Checkout, importer: string, specifier: string): string | undefined {
  const path = resolveSpecifier(importer, specifier)
  return path === undefined ? undefined : resolveFile(project, path)
}

/** Файл, где объявлено то, что `file` отдаёт под именем `name`: реэкспорт ведёт во вход модуля, а вход — в файл ручки. */
export function declaringFile(project: Checkout, file: string, name: string, seen = new Set([file])): string {
  for (const { groups: { names = '', specifier = '' } = {} } of project.source(file).code.matchAll(REEXPORTS)) {
    for (const item of names.split(',')) {
      const [local = '', exported = local] = item.trim().split(/\s+as\s+/u)
      if (exported !== name) continue
      const target = importedFile(project, file, specifier)
      return target === undefined || seen.has(target) ? file : declaringFile(project, target, local, seen.add(target))
    }
  }
  return file
}

/** Что `file` импортирует и тут же зовёт: файл с объявлением каждой такой функции. */
export function calledImports(project: Checkout, file: string): Map<string, string> {
  const source = project.source(file)
  const called = new Map<string, string>()
  for (const { groups: { clause = '', specifier = '' } = {} } of source.code.matchAll(
    /\bimport\s+(?<clause>[^"';]*?)\s*from\s*["'](?<specifier>[^"'\n]+)["']/gu,
  )) {
    const target = importedFile(project, file, specifier)
    if (target === undefined) continue
    for (const item of (/\{(?<list>[^}]*)\}/u.exec(clause)?.groups?.list ?? '').split(',')) {
      const [name = '', local = name] = item.trim().split(/\s+as\s+/u)
      if (
        name === '' ||
        !new RegExp(String.raw`(?<![\w$.])${local.replaceAll('$', String.raw`\$`)}\s*\(`, 'u').test(source.bare)
      ) {
        continue
      }
      called.set(local, declaringFile(project, target, name))
    }
  }
  return called
}

/** Файлы, из которых состоит ручка: сама, модуль за реэкспортом и фабрика в `export default make(…)`. */
export function handlerFiles(project: Checkout, route: string): string[] {
  const file = declaringFile(project, route, 'default')
  const factory = /\bexport\s+default\s+(?<name>[\w$]+)\s*\(/u.exec(project.source(file).bare)?.groups?.name
  const made = factory === undefined ? undefined : calledImports(project, file).get(factory)
  return [...new Set([route, file, ...(made === undefined ? [] : [made])])]
}

export interface Reached {
  /** Вход и файлы проекта, которые загрузятся вместе с ним. */
  files: Set<string>
  /** Пакет → файл, который импортирует его первым. */
  packages: Map<string, string>
}

/** Всё, что тянет за собой вход. */
export function walkImports(project: Checkout, entry: string): Reached {
  const reached: Reached = { files: new Set([entry]), packages: new Map() }
  for (const file of reached.files) {
    /* `package.json` и другие данные импортируют ради значений: дальше них цепочка не идёт, а как код они не разбираются. */
    if (file.endsWith('.json')) continue
    for (const specifier of runtimeImports(project, file)) {
      const path = resolveSpecifier(file, specifier)
      if (path === undefined) {
        if (!reached.packages.has(specifier)) reached.packages.set(specifier, file)
      } else {
        const target = resolveFile(project, path)
        if (target !== undefined) reached.files.add(target)
      }
    }
  }
  return reached
}
