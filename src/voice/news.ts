/* NEWS FILES, read at build time: `*.md` with front matter. The bodies are rendered here and stay on the server, the tab gets html only for the
   entries it shows. A broken file fails the build: nobody would notice a silently missing entry. */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { OWN_PATH } from '../access/own-path.ts'
import { compareVersions, type NewsFile } from './types.ts'

const FRONT_MATTER = /^---[ \t]*\r?\n(?<head>[\s\S]*?)\r?\n---[ \t]*(?:\r?\n(?<body>[\s\S]*))?$/u
const FIELD = /^(?<key>[a-z]+):(?<value>.*)$/u
const QUOTED = /^(?<quote>["'])(?<value>.*)\k<quote>$/u
const KEYS: ReadonlySet<string> = new Set(['version', 'date', 'title', 'line', 'to', 'try', 'for', 'answers'])
const VERSION = /^\d{4}\.\d{2}\.\d{2}-\d{1,6}$/u
const DATE = /^\d{4}-\d{2}-\d{2}$/u
/* The largest id the column of messages holds. */
const ID_MAX = 2_147_483_647

function fieldsOf(head: string): Map<string, string> {
  const fields = new Map<string, string>()
  for (const line of head.split(/\r?\n/u)) {
    if (line.trim() === '') continue
    const { key, value = '' } = FIELD.exec(line)?.groups ?? {}
    if (key === undefined) throw new Error(`строка «${line}» не вида «поле: значение»`)
    if (!KEYS.has(key)) throw new Error(`неизвестное поле «${key}»`)
    if (fields.has(key)) throw new Error(`поле «${key}» задано дважды`)
    const trimmed = value.trim()
    const bare = QUOTED.exec(trimmed)?.groups?.value ?? trimmed
    if (bare === '') throw new Error(`поле «${key}» пустое`)
    fields.set(key, bare)
  }
  return fields
}

const listOf = (value: string | undefined): string[] =>
  value === undefined
    ? []
    : value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)

/* A date that does not exist («2026-02-30») rolls over to another one. */
function isDate(value: string): boolean {
  const day = new Date(`${value}T00:00:00Z`)
  return DATE.test(value) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)
}

/* What of an element goes into a line of plain text: its words, or nothing. */
const own = (children: string): string => children
const none = (): string => ''

/* The one line of a card: the first item of the first list, else the first sentence, without markup. */
function firstLine(body: string): string {
  let item: string | undefined
  let paragraph: string | undefined
  Bun.markdown.render(body, {
    /* A nested list is not a part of its item's line. */
    list: (children, { depth }) => (depth === 0 ? children : ''),
    listItem: (children, { depth, index }) => {
      if (depth === 0 && index === 0) item ??= children
      return children
    },
    paragraph: (children) => {
      paragraph ??= children
      return children
    },
    heading: none,
    code: none,
    html: none,
    image: none,
    link: own,
    strong: own,
    emphasis: own,
    codespan: own,
    strikethrough: own,
  })
  const found = item ?? paragraph?.split(/(?<=[.!?…])\s/u)[0] ?? ''
  return found
    .replaceAll(/<\/?[a-z][^<>]*>/giu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
}

function parse(source: string): NewsFile {
  const found = FRONT_MATTER.exec(source.replace(/^\uFEFF/u, ''))?.groups
  if (!found) throw new Error('нет блока полей между строками «---» в начале файла')
  const fields = fieldsOf(found.head!)
  const required = (key: string): string => {
    const value = fields.get(key)
    if (value === undefined) throw new Error(`нет поля «${key}»`)
    return value
  }
  const version = required('version')
  if (!VERSION.test(version)) throw new Error(`version «${version}» не вида ГГГГ.ММ.ДД-номер`)
  const date = required('date')
  if (!isDate(date)) throw new Error(`date «${date}» не дата вида ГГГГ-ММ-ДД`)
  const title = required('title')

  const to = fields.get('to')
  if (to !== undefined && !OWN_PATH.test(to)) throw new Error(`to «${to}» не адрес внутри портала`)
  const tryWords = fields.get('try')
  if (tryWords !== undefined && to === undefined) throw new Error('поле «try» без «to»: ссылке некуда вести')
  const answers = listOf(fields.get('answers')).map((item) => {
    const id = /^\d+$/u.test(item) ? Number(item) : 0
    if (id < 1 || id > ID_MAX) throw new Error(`answers: «${item}» не номер сообщения`)
    return id
  })

  const body = (found.body ?? '').trim()
  if (body === '') throw new Error('нет текста записи')
  return {
    version,
    date,
    title,
    line: fields.get('line') ?? firstLine(body),
    ...(to !== undefined && { to }),
    ...(tryWords !== undefined && { try: tryWords }),
    html: Bun.markdown.html(body, { autolinks: true }),
    for: listOf(fields.get('for')),
    answers,
  }
}

/** All entries of the folder, the newest first. */
export async function readNews(folder: string): Promise<NewsFile[]> {
  if (typeof Bun === 'undefined') {
    throw new Error('[nuxt-stack] stack.voice: новости собирает Bun, соберите проект через `bun --bun nuxt build`')
  }
  const names = (await readdir(folder)).filter((name) => name.endsWith('.md')).toSorted()
  const sources = await Promise.all(names.map((name) => readFile(join(folder, name), 'utf8')))
  const files = new Map<string, string>()
  const entries = names.map((name, index) => {
    try {
      const entry = parse(sources[index]!)
      const twin = files.get(entry.version)
      if (twin !== undefined) throw new Error(`version ${entry.version} уже у файла ${twin}`)
      files.set(entry.version, name)
      return entry
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      throw new Error(`[nuxt-stack] новости, ${join(folder, name)}: ${why}`, { cause: error })
    }
  })
  return entries.toSorted((one, other) => compareVersions(other.version, one.version))
}
