/* Что Nuxt подставил бы сам: читаем объявления, которые `nuxt prepare` пишет для проверки типов. */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export interface AutoImport {
  /** Имя экспорта; `*` — весь модуль. */
  name: string
  as: string
  /** Пакет, `#`-алиас или полный путь к файлу. */
  from: string
}

export interface ProjectComponent {
  path: string
  member: string
}

export interface Components {
  /** Компоненты самого проекта: их подключаем файлом. */
  project: Map<string, ProjectComponent>
  /** Имена чужих (`@nuxt/ui` и прочих): их модули живут только в сборке Nuxt, они остаются тесту. */
  library: string[]
}

/* Пакеты, чей код живёт только внутри сборки Nuxt: он импортирует виртуальные модули. */
const NUXT_PACKAGE = /^(?:nuxt$|nuxt-|@nuxt\/|@nuxtjs\/|@pinia\/)/u
/* `@pinia/nuxt` отдаёт их из самой pinia. */
const FROM_PINIA: Record<string, true> = { defineStore: true, storeToRefs: true, acceptHMRUpdate: true }

function read(root: string, file: string): string {
  const path = join(root, '.nuxt', file)
  if (!existsSync(path)) throw new Error(`Нет ${path}: сначала \`nuxt prepare\``)
  return readFileSync(path, 'utf8')
}

/** Пакет, из которого приходит импорт; у файла проекта — нет. */
function packageOf(from: string): string | undefined {
  const installed = from.lastIndexOf('/node_modules/')
  if (installed === -1 && isAbsolute(from)) return undefined
  const [first = '', second = ''] = from.slice(installed === -1 ? 0 : installed + '/node_modules/'.length).split('/')
  return first.startsWith('@') ? `${first}/${second}` : first
}

export const isProjectFile = (from: string): boolean => packageOf(from) === undefined && !from.startsWith('#')

/** Рантайм Nuxt: в `bun test` его модули не загрузить, их место занимают заглушки. */
export function isNuxtRuntime(root: string, from: string): boolean {
  if (from.startsWith('#') || from.startsWith(`${join(root, '.nuxt')}/`)) return true
  return NUXT_PACKAGE.test(packageOf(from) ?? '')
}

/** `.nuxt/types/imports.d.ts`: в `declare global` только значения, типы идут отдельными `export type`. */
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

/** Компоненты из `.nuxt/components.d.ts`: свои и чужие. */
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
