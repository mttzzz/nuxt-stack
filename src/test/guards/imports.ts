import { posix } from 'node:path'

import type { Transpiler } from 'bun'

import type { Checkout } from './checkout.ts'

/* Nuxt aliases: `~~`, `@@` are the root, `~`, `@` are app/. */
const ALIASES: readonly (readonly [prefix: string, directory: string])[] = [
  ['~~/', ''],
  ['@@/', ''],
  ['~/', 'app/'],
  ['@/', 'app/'],
  ['#server/', 'server/'],
  ['#shared/', 'shared/'],
]

/** Path from the project root that the specifier points to; `undefined` for packages and for paths that leave the root. */
export function resolveSpecifier(importer: string, specifier: string): string | undefined {
  const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix))
  if (alias !== undefined) return posix.normalize(alias[1] + specifier.slice(alias[0].length))
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined
  const target = posix.join(posix.dirname(importer), specifier)
  return target.startsWith('../') ? undefined : target
}

/** The file that will be loaded for a path without an extension. */
export function resolveFile(project: Checkout, path: string): string | undefined {
  const candidates = ['.ts', '.vue', '.js', '.mjs', '/index.ts'].map((ending) => path + ending)
  const isFile = /\.(?:[cm]?[jt]s|vue|json)$/u.test(path)
  return (isFile ? [path] : candidates).find((candidate) => project.exists(candidate))
}

/** Imports that Bun will execute: it strips type imports and does not treat text in strings and comments as an import. */
export function runtimeImports(project: Checkout, file: string): string[] {
  const transpiler: Transpiler = new Bun.Transpiler({ loader: 'ts' })
  /* The transpiler does not accept a `#!` line. */
  const { code } = project.source(file)
  return transpiler.scanImports(code.replace(/^#![^\n]*/u, '')).map(({ path }) => path)
}

const REEXPORTS = /\bexport\s*\{(?<names>[^}]*)\}\s*from\s*(?<quote>["'])(?<specifier>[^"'\n]+)\k<quote>/gu

/** Project file for a specifier from `importer`; `undefined` for packages and virtual modules. */
function importedFile(project: Checkout, importer: string, specifier: string): string | undefined {
  const path = resolveSpecifier(importer, specifier)
  return path === undefined ? undefined : resolveFile(project, path)
}

/** The file that declares what `file` exports as `name`: a re-export leads to the module entry, and the entry to the endpoint's file. */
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

/** What `file` imports and calls right there: the declaring file of each such function. */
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

/** Files that make up an endpoint: itself, the module behind a re-export and the factory in `export default make(…)`. */
export function handlerFiles(project: Checkout, route: string): string[] {
  const file = declaringFile(project, route, 'default')
  const factory = /\bexport\s+default\s+(?<name>[\w$]+)\s*\(/u.exec(project.source(file).bare)?.groups?.name
  const made = factory === undefined ? undefined : calledImports(project, file).get(factory)
  return [...new Set([route, file, ...(made === undefined ? [] : [made])])]
}

export interface Reached {
  /** The entry and the project files that will be loaded with it. */
  files: Set<string>
  /** Package → the file that imports it first. */
  packages: Map<string, string>
}

/** Everything the entry pulls in. */
export function walkImports(project: Checkout, entry: string): Reached {
  const reached: Reached = { files: new Set([entry]), packages: new Map() }
  for (const file of reached.files) {
    /* `package.json` and other data are imported for their values: the chain goes no further, and they are not parsed as code. */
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
