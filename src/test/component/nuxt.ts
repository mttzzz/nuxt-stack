/* What Nuxt would inject itself: we read the declarations that `nuxt prepare` writes for type checking. */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export interface AutoImport {
  /** Export name; `*` is the whole module. */
  name: string
  as: string
  /** Package, `#` alias or full path to the file. */
  from: string
}

export interface ProjectComponent {
  path: string
  member: string
}

export interface Components {
  /** The project's own components: we wire them in by file. */
  project: Map<string, ProjectComponent>
  /** Names of third-party components (`@nuxt/ui` and others): their modules exist only in the Nuxt build, they are left to the test. */
  library: string[]
}

/* Packages whose code lives only inside the Nuxt build: it imports virtual modules. */
const NUXT_PACKAGE = /^(?:nuxt$|nuxt-|@nuxt\/|@nuxtjs\/|@pinia\/)/u
/* `@pinia/nuxt` re-exports them from pinia itself. */
const FROM_PINIA: Record<string, true> = { defineStore: true, storeToRefs: true, acceptHMRUpdate: true }

function read(root: string, file: string): string {
  const path = join(root, '.nuxt', file)
  if (!existsSync(path)) throw new Error(`Нет ${path}: сначала \`nuxt prepare\``)
  return readFileSync(path, 'utf8')
}

/** The package an import comes from; a project file has none. */
function packageOf(from: string): string | undefined {
  const installed = from.lastIndexOf('/node_modules/')
  if (installed === -1 && isAbsolute(from)) return undefined
  const [first = '', second = ''] = from.slice(installed === -1 ? 0 : installed + '/node_modules/'.length).split('/')
  return first.startsWith('@') ? `${first}/${second}` : first
}

export const isProjectFile = (from: string): boolean => packageOf(from) === undefined && !from.startsWith('#')

/** Nuxt runtime: its modules cannot be loaded in `bun test`, stubs take their place. */
export function isNuxtRuntime(root: string, from: string): boolean {
  if (from.startsWith('#') || from.startsWith(`${join(root, '.nuxt')}/`)) return true
  return NUXT_PACKAGE.test(packageOf(from) ?? '')
}

/** `.nuxt/types/imports.d.ts`: `declare global` has only values, types come as separate `export type`. */
export function readImports(root: string): AutoImport[] {
  const directory = join(root, '.nuxt/types')
  const lines = read(root, 'types/imports.d.ts').matchAll(
    /^ {2}const (?<as>[\w$]+): typeof import\('(?<from>[^']+)'\)(?:\.(?<name>[\w$]+))?;?$/gmu,
  )
  return Array.from(lines, ({ groups }) => {
    const { as = '', from = '', name = '*' } = groups ?? {}
    if (as in FROM_PINIA && from.includes('@pinia/nuxt')) return { as, name, from: 'pinia' }
    return { as, name, from: from.startsWith('.') ? resolve(directory, from) : from }
  })
}

/** Components from `.nuxt/components.d.ts`: the project's own and third-party ones. */
export function readComponents(root: string): Components {
  const directory = join(root, '.nuxt')
  const lines = read(root, 'components.d.ts').matchAll(
    /^export const (?<tag>[\w$]+): (?:\w+<)?typeof import\((?<quote>["'])(?<from>[^"']+)\k<quote>\)(?:\.(?<member>\w+)|\[["'](?<key>\w+)["']\])>?;?$/gmu,
  )
  const project = new Map<string, ProjectComponent>()
  const library: string[] = []
  for (const { groups } of lines) {
    const { tag = '', from = '', member, key = '' } = groups ?? {}
    const path = from.startsWith('.') ? resolve(directory, from) : from
    if (isProjectFile(path) && !isNuxtRuntime(root, path)) project.set(tag, { path, member: member ?? key })
    else library.push(tag)
  }
  return { project, library }
}
