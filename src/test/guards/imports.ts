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
