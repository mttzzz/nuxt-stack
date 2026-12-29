import { at, type Checkout } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { declaredTables, tablesWithoutDays } from './live-tables.ts'
import { lineOf, type Source, valueEnd } from './source.ts'

const SCREENS = ['app/**/*.{ts,vue}', 'layers/**/*.{ts,vue}', 'shared/**/*.ts']
const READ = /(?<![\w$.])queryFn\s*(?=[:(,}])/gu
const META = /(?<![\w$.])meta\s*:\s*(?=\{)/gu
/** They take the options of a query. */
const TAKES = new Set([
  'useQuery',
  'useQueries',
  'useInfiniteQuery',
  'queryOptions',
  'fetchQuery',
  'prefetchQuery',
  'ensureQueryData',
])
/** What stands around the options and changes nothing of them. */
const PASSES = new Set(['computed', 'map', 'return'])
const CALLED = /(?<name>[\w$]+)\s*(?:<[^()]*>)?\s*$/u
/* By the name it has in the file: a composable of the project may be called the same. */
const LISTS = /\bimport\s*\{(?<names>[^}]*)\}\s*from\s*["']@mttzzz\/nuxt-stack\/tables["']/gu
const TOPIC = /\b(?<name>[\w$]+)\s*:\s*(?:Changed|Told)\b/gu
const QUOTED = /^(?<quote>["'`])(?<text>[\s\S]*)\k<quote>$/u

interface Value {
  start: number
  text: string
}

/** The bracket that is open at `offset`. */
function opening(bare: string, offset: number): number {
  let depth = 0
  for (let index = offset - 1; index >= 0; index -= 1) {
    const char = bare[index]
    if (char === ')' || char === ']' || char === '}') depth += 1
    else if (char === '(' || char === '[' || char === '{') {
      if (depth === 0) return index
      depth -= 1
    }
  }
  return -1
}

/** What stands between the commas of the brackets that open at `open`. */
export function partsOf({ code, bare }: Source, open: number): Value[] {
  const parts: Value[] = []
  for (let start = open + 1; start < bare.length;) {
    const end = valueEnd(bare, start)
    const text = code.slice(start, end)
    if (text.trim() !== '') parts.push({ start: start + text.length - text.trimStart().length, text: text.trim() })
    if (bare[end] !== ',') break
    start = end + 1
  }
  return parts
}

/** The value of a key of the object that opens at `open`; a shorthand is its own value. */
export function valueOf(source: Source, open: number, key: string): Value | undefined {
  for (const { start, text } of partsOf(source, open)) {
    const found = new RegExp(String.raw`^(?:async\s+)?${key}(?<colon>\s*:\s*)?(?![\w$])`, 'u').exec(text)
    if (found)
      return found.groups?.colon
        ? { start: start + found[0].length, text: text.slice(found[0].length) }
        : { start, text }
  }
  return undefined
}

export const literal = (text: string): string | undefined => QUOTED.exec(text)?.groups?.text

/** Tables that tell of their changes and topics that are told: does the message say of which days it is? */
function heard(project: Checkout): Map<string, boolean> {
  const names = new Map<string, boolean>()
  const dayless = tablesWithoutDays(project)
  for (const [name, kind] of declaredTables(project) ?? []) if (kind === 'watched') names.set(name, !dayless.has(name))
  for (const file of [...SCREENS, 'server/**/*.ts'].flatMap((pattern) => project.files(pattern))) {
    for (const { groups } of project.source(file).bare.matchAll(TOPIC)) names.set(groups!.name!, false)
  }
  return names
}

/** What is wrong with a `live` that is written out here. */
function wrongIn(source: Source, live: Value, names: ReadonlyMap<string, boolean>): string[] {
  if (literal(live.text)?.trim() === '') return ['live is empty: name the tables, or say why the read is not live']
  if (!live.text.startsWith('[')) return []
  return partsOf(source, live.start).flatMap(({ start, text }) => {
    let named = text
    let days: Value | undefined
    if (text.startsWith('[')) named = partsOf(source, start)[0]?.text ?? ''
    else if (text.startsWith('{') && !text.includes('...')) {
      const table = valueOf(source, start, 'table')
      days = valueOf(source, start, 'days')
      if (!table || !(days ?? valueOf(source, start, 'of')))
        return [`${text} is no table, no row and no { table: 'orders', of: 'group/…', days: [first, last] }`]
      named = table.text
    }
    const name = literal(named)
    if (name === undefined) return []
    if (!names.has(name)) return [`${name} tells nobody of its changes: no watch(${name}, …) and no such topic`]
    return days !== undefined && names.get(name) === false
      ? [`${name} says of no change which day it is of, so days save nothing: watch(${name}, …, { days: 'column' })`]
      : []
  })
}

/** The calls of `name`, `useList<Row>({ … })`: where each stands and where its bracket opens. */
function callsOf({ bare }: Source, name: string): { index: number; open: number }[] {
  return Array.from(bare.matchAll(new RegExp(String.raw`(?<![\w$.])${name}\s*(?=[<(])`, 'gu')), (match) => {
    let open = match.index + match[0].length
    for (let depth = 0; open < bare.length && (bare[open] !== '(' || depth > 0); open += 1) {
      if (bare[open] === '<') depth += 1
      else if (bare[open] === '>' && bare[open - 1] !== '=') depth -= 1
    }
    return { index: match.index, open }
  })
}

/** A wrapper that passes on what it was given, whole or by a spread, is passed over: the inspection sees the list itself. */
function problemsOfList(source: Source, open: number, names: ReadonlyMap<string, boolean>): string[] {
  const [options] = partsOf(source, open)
  if (!options?.text.startsWith('{')) return []
  const live = valueOf(source, options.start, 'live')
  if (!live) {
    return partsOf(source, options.start).some(({ text }) => text.startsWith('...'))
      ? []
      : ["live: ['orders'] — the tables the endpoint of the list reads, or a sentence why it is not live"]
  }
  const { length = 0 } = /^\(\)\s*=>\s*/u.exec(live.text)?.[0] ?? {}
  return wrongIn(source, { start: live.start + length, text: live.text.slice(length) }, names)
}

function listsOf(source: Source): string[] {
  return Array.from(source.code.matchAll(LISTS), ({ groups }) => groups!.names!.split(',')).flatMap((names) =>
    names.flatMap((each) => {
      const [name = '', own = name] = each.trim().split(/\s+as\s+/u)
      return ['useList', 'useInfiniteRows'].includes(name) ? [own] : []
    }),
  )
}

function problemsOf(source: Source, open: number, names: ReadonlyMap<string, boolean>): string[] {
  const meta = valueOf(source, open, 'meta')
  const isObject = meta?.text.startsWith('{') === true
  const live = isObject ? valueOf(source, meta.start, 'live') : undefined
  /* A `meta` made elsewhere is judged by its name: `meta: liveOf('orders')`. */
  const isMadeElsewhere = isObject ? /\.\.\.[\w$.]*live/iu.test(meta.text) : /\blive/iu.test(meta?.text ?? '')
  if (!live && !isMadeElsewhere) {
    return ["meta: { live: ['orders'] } — the tables the answer is made of, or a sentence why it is not live"]
  }
  if (!live) return []
  const problems = wrongIn(source, live, names)
  if (!live.text.startsWith('[')) return problems
  const interval = valueOf(source, open, 'refetchInterval')
  if (interval && interval.text !== 'false')
    problems.push(
      'refetchInterval beside live is a leftover of polling: the changes come by themselves, and an answer that changes by the clock says how long it holds, meta: { live, until }',
    )
  return problems
}

/** Does the object that opens at `open` stand where such a call takes its options, or among the `queries` of one? What a `queryFn` gives back
 *  does not. */
function isOfQuery(source: Source, open: number): boolean {
  const { bare } = source
  for (let inside = open, around = opening(bare, open); around !== -1; around = opening(bare, inside)) {
    const before = bare.slice(Math.max(0, around - 300), around).trimEnd()
    if (bare[around] === '(') {
      const { name } = CALLED.exec(before)?.groups ?? {}
      if (name !== undefined && TAKES.has(name)) return true
      if (name !== undefined && !PASSES.has(name)) return false
    } else if (bare[around] === '{' && !before.endsWith('=>')) {
      const queries = valueOf(source, around, 'queries')
      if (!queries || inside < queries.start || inside >= queries.start + queries.text.length) return false
    }
    inside = around
  }
  return false
}

/** A `meta` written over the spread options of another place takes the whole former one away, and its `live` with it. */
function overwritten(source: Source, index: number): string[] {
  const open = opening(source.bare, index)
  if (source.bare[open] !== '{' || valueOf(source, open, 'queryFn')) return []
  const shared = partsOf(source, open).find(({ start, text }) => start < index && text.startsWith('...'))
  const own = partsOf(source, source.bare.indexOf('{', index))
  if (!shared || own.some(({ text }) => /^(?:\.\.\.|live\b)/u.test(text)) || !isOfQuery(source, open)) return []
  const kept = [`${shared.text}.meta`, ...own.map(({ text }) => text)].join(', ').replaceAll(/\s+/gu, ' ')
  return [`this meta takes away the one of ${shared.text.replaceAll(/\s+/gu, ' ')}, with its live: meta: { ${kept} }`]
}

/**
 * Every read of the tab says what it is made of, right beside its `queryFn` or in the options of its list, so whatever page shows it is live.
 * A read that says nothing shows old rows in silence.
 */
export const liveQueriesGuard = defineGuard('Live queries', (project) => ({
  async 'every read names its tables, or a sentence says why not'() {
    const realtime = at(await project.nuxtConfig(), 'stack.realtime')
    if (realtime === undefined || realtime === false) return []
    const names = heard(project)
    return SCREENS.flatMap((pattern) => project.files(pattern)).flatMap((file) => {
      const source = project.source(file)
      const say = (index: number, problems: string[]): string[] =>
        problems.map((text) => `${file}:${String(lineOf(source.code, index))}: ${text}`)
      const lost = [...source.bare.matchAll(META)].flatMap(({ index }) => say(index, overwritten(source, index)))
      const lists = listsOf(source)
        .flatMap((name) => callsOf(source, name))
        .flatMap(({ index, open }) => say(index, problemsOfList(source, open, names)))
      const queries = [...source.bare.matchAll(READ)].flatMap(({ index }) => {
        const open = opening(source.bare, index)
        /* `interface Options { queryFn: … }` and a parameter that takes the function apart are not reads. */
        const before = source.bare.slice(0, open).trimEnd()
        const isType = /\b(?:interface\s[^{};]*|type\s[^{};=]*=)$/u.test(before)
        if (source.bare[open] !== '{' || isType) return []
        return say(index, problemsOf(source, open, names))
      })
      return [...queries, ...lost, ...lists]
    })
  },
}))
