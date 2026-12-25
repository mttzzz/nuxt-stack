/* РАЗБОР ШАБЛОНОВ ДЛЯ ГАРДОВ — парсером самого Vue: `>` в выражении, перенос атрибута и вложенность регулярка не разберёт. */

import { posix } from 'node:path'

import { parse, type SFCTemplateBlock } from 'vue/compiler-sfc'

import type { Checkout } from './checkout.ts'
import { resolveSpecifier } from './imports.ts'
import type { Source } from './source.ts'

type Nodes = NonNullable<SFCTemplateBlock['ast']>['children']

export interface Tag {
  file: string
  line: number
  /** `u-button`, `UButton` и `LazyUButton` — одно имя; тег HTML — как написан. */
  name: string
  /** Написан с `Lazy`: код приедет отдельным чанком. */
  isLazy: boolean
  parent: Tag | undefined
  /** Вложенные теги и текст, как он написан; `{{ … }}` — тоже текст. */
  children: (Tag | string)[]
  /** Атрибуты и свойства в kebab-case. У привязанных — выражение: `:open="false"` — `false`. */
  props: ReadonlyMap<string, string>
  /** Событие → обработчик и его модификаторы. */
  events: ReadonlyMap<string, { code: string; modifiers: readonly string[] }>
  /** Слот родителя, в который положен `<template #имя>`. */
  slot: string | undefined
  /** `v-bind="…"` целым объектом: что в нём, шаблон не говорит. */
  hasSpread: boolean
}

const kebab = (name: string): string => name.replaceAll(/\B[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)
const pascal = (tag: string): string =>
  tag.includes('-') ? tag.replaceAll(/(?:^|-)(?<letter>\w)/gu, (_, letter: string) => letter.toUpperCase()) : tag

function read(file: string, nodes: Nodes, parent: Tag | undefined, all: Tag[]): (Tag | string)[] {
  const children: (Tag | string)[] = []
  for (const node of nodes) {
    if (!('tag' in node)) {
      const { source } = node.loc
      if (source.trim() !== '' && !source.startsWith('<!--')) children.push(source)
      continue
    }

    const props = new Map<string, string>()
    const events: Map<string, { code: string; modifiers: readonly string[] }> = new Map()
    let slot: string | undefined
    let hasSpread = false
    for (const prop of node.props) {
      if (!('modifiers' in prop)) {
        props.set(kebab(prop.name), prop.value?.content ?? '')
        continue
      }
      const argument = prop.arg?.loc.source ?? ''
      const code = prop.exp?.loc.source ?? ''
      if (prop.name === 'bind' && argument === '') hasSpread = true
      else if (prop.name === 'bind') props.set(kebab(argument), code || argument)
      else if (prop.name === 'model') props.set(`v-model${argument && `:${argument}`}`, code)
      else if (prop.name === 'on') events.set(argument, { code, modifiers: prop.modifiers.map((it) => it.content) })
      else if (prop.name === 'slot') slot = argument || 'default'
      else props.set(`v-${prop.name}`, code)
    }

    const name = pascal(node.tag)
    const isLazy = /^Lazy[A-Z]/u.test(name)
    const tag: Tag = {
      file,
      line: node.loc.start.line,
      name: isLazy ? name.slice(4) : name,
      isLazy,
      parent,
      children: [],
      props,
      events,
      slot,
      hasSpread,
    }
    all.push(tag)
    tag.children = read(file, node.children, tag, all)
    children.push(tag)
  }
  return children
}

const templates = new WeakMap<Checkout, Map<string, Tag[]>>()

/** Все теги шаблона подряд, как в файле. */
export function tagsOf(project: Checkout, file: string): readonly Tag[] {
  let known = templates.get(project)
  if (known === undefined) templates.set(project, (known = new Map()))
  let tags = known.get(file)
  if (tags === undefined) {
    tags = []
    known.set(file, tags)
    /* Без `prefixIdentifiers: false` Vue разбирает Babel-ом каждое выражение: втрое дольше, а гардам хватает их текста. */
    const options = { filename: file, sourceMap: false, templateParseOptions: { prefixIdentifiers: false } }
    read(file, parse(project.text(file), options).descriptor.template?.ast?.children ?? [], undefined, tags)
  }
  return tags
}

/** Теги всех экранов проекта. */
export function screenTags(project: Checkout): Tag[] {
  const files = project.files('{app,layers}/**/*.vue')
  if (files.length === 0) throw new Error('app/: не найдено ни одного .vue — гард запущен не в корне проекта')
  return files.flatMap((file) => tagsOf(project, file))
}

export const place = ({ file, line }: Tag): string => `${file}:${line}`

export function* ancestors(tag: Tag): Generator<Tag> {
  for (let up = tag.parent; up !== undefined; up = up.parent) yield up
}

export function* descendants(tag: Tag): Generator<Tag> {
  for (const child of tag.children) {
    if (typeof child === 'string') continue
    yield child
    yield* descendants(child)
  }
}

const COMPONENTS = '.nuxt/components.d.ts'
const declared = new WeakMap<Checkout, Map<string, string>>()

/** Компоненты проекта по именам, которые дал им Nuxt. */
function autoImported(project: Checkout): Map<string, string> {
  let known = declared.get(project)
  if (known === undefined) {
    if (!project.exists(COMPONENTS)) throw new Error(`${COMPONENTS}: файла нет — выполните nuxt prepare`)
    const lines = project
      .text(COMPONENTS)
      .matchAll(/^export const (?<name>\w+): typeof import\((?<quote>["'])(?<path>[^"']+\.vue)\k<quote>\)/gmu)
    known = new Map(Array.from(lines, ({ groups: { name = '', path = '' } = {} }) => [name, posix.join('.nuxt', path)]))
    declared.set(project, known)
  }
  return known
}

const IMPORT = /\bimport\s+(?<name>\w+)\s+from\s+(?<quote>["'])(?<specifier>[^"']+\.vue)\k<quote>/gu
const imported = new WeakMap<Source, Map<string, string>>()

/** Файл своего компонента: импортированного в скрипте или подставленного Nuxt. У библиотечных и у тегов HTML — `undefined`. */
export function componentFile(project: Checkout, { file, name }: Tag): string | undefined {
  if (!/^[A-Z]/u.test(name)) return undefined
  const source = project.source(file)
  let own = imported.get(source)
  if (own === undefined) {
    const lines = source.code.matchAll(IMPORT)
    own = new Map(Array.from(lines, ({ groups: { name: local = '', specifier = '' } = {} }) => [local, specifier]))
    imported.set(source, own)
  }
  const specifier = own.get(name)
  const found = specifier === undefined ? autoImported(project).get(name) : resolveSpecifier(file, specifier)
  return found === undefined || found.includes('node_modules/') || !project.exists(found) ? undefined : found
}
