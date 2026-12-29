import { at, type Checkout } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { rewritesOf } from './rewrites.ts'
import { closing, findCalls, lineOf, readSource, type Source, valueEnd } from './source.ts'

/* `export const claims = pgTable(…)`, `snakeCase.table(…)`, `schema.table(…)`. */
const TABLE = /\bconst\s+(?<name>[\w$]+)\s*=\s*(?:pgTable|[\w$]+\.table)\s*\(/gu

interface Entry {
  place: string
  /** The table inside `watch(…)` or `watchOf(…)`; without it there is a sentence. */
  watched: string | undefined
  /** The code of the entry: `watch(…)`, or the sentence without its quotes. */
  value: string
}

const WATCH = /\bwatch(?:Of)?\s*\(/gu

/** `item` for `const item = watch(…)` above the list: what a child row is told by may serve its owner too. */
function writtenOut({ bare, code }: Source, value: string): string {
  if (!/^[\w$]+$/u.test(value)) return value
  const found = new RegExp(String.raw`\bconst\s+${RegExp.escape(value)}\s*=\s*(?=watch(?:Of)?\s*\()`, 'u').exec(bare)
  if (!found) return value
  const start = found.index + found[0].length
  return code.slice(start, closing(bare, bare.indexOf('(', start)) + 1)
}

/** Of `watch(table, columns, circlesOf, options)`, `watchOf(table, key, owner, options)` and `watchOf(table, { key: owner }, options)`: not those of
 *  the owner inside. */
function optionsOf({ value }: Entry): string | undefined {
  const [, by, third, fourth] = findCalls(readSource(value), WATCH)[0]?.args ?? []
  return by?.startsWith('{') === true ? third : fourth
}

/* Entries of `defineTables({ … })`, by name. What is not written out, `...others`, has no name and is not found. */
function entriesOf(project: Checkout): Map<string, Entry> | undefined {
  let entries: Map<string, Entry> | undefined
  for (const file of project.files('server/**/*.ts')) {
    const source = project.source(file)
    for (const { open } of findCalls(source, /\bdefineTables\s*\(/gu)) {
      entries ??= new Map()
      const list = source.bare.indexOf('{', open)
      for (let start = list + 1; start < source.bare.length && source.bare[start - 1] !== '}';) {
        const end = valueEnd(source.bare, start)
        const text = source.code.slice(start, end)
        const { quote = '', name } = /^\s*(?<quote>["']?)(?<name>[\w$-]+)\k<quote>\s*:/u.exec(text)?.groups ?? {}
        if (name !== undefined) {
          const offset = start + text.indexOf(`${quote}${name}`)
          const written = writtenOut(source, text.slice(text.indexOf(':') + 1).trim())
          const watched = /^watch(?:Of)?\s*\(\s*(?<table>[\w$.]+)/u.exec(written)?.groups?.table
          const value = written.replace(/^(?<quote>["'`])(?<said>.*)\k<quote>$/su, '$<said>')
          entries.set(name, { place: `${file}:${String(lineOf(source.code, offset))}`, watched, value })
        }
        start = end + 1
      }
    }
  }
  return entries
}

/** The names of `defineTables`: does a table tell of its changes, or is it named with a reason. `undefined`: the project has no list. */
export function declaredTables(project: Checkout): Map<string, 'watched' | 'named'> | undefined {
  const entries = entriesOf(project)
  return (
    entries && new Map([...entries].map(([name, { watched }]) => [name, watched === undefined ? 'named' : 'watched']))
  )
}

/** Watched tables whose `watch` surely names no day: options that are made elsewhere may. */
export function tablesWithoutDays(project: Checkout): Set<string> {
  return new Set(
    [...(entriesOf(project) ?? [])].flatMap(([name, entry]) => {
      const options = optionsOf(entry) ?? '{}'
      const isKnown = entry.watched !== undefined && options.startsWith('{') && !options.includes('...')
      return isKnown && !/\bdays\b/u.test(options) ? [name] : []
    }),
  )
}

interface Table {
  place: string
  /** The code between the brackets of `pgTable(…)`. */
  text: string
}

const tablesOf = (project: Checkout): Map<string, Table> =>
  new Map(
    project.files('server/**/*.ts').flatMap((file) => {
      const source = project.source(file)
      return [...source.bare.matchAll(TABLE)].map((found): [string, Table] => {
        const open = found.index + found[0].length
        const place = `${file}:${String(lineOf(source.code, found.index))}`
        return [found.groups?.name ?? '', { place, text: source.code.slice(open, closing(source.bare, open - 1)) }]
      })
    }),
  )

/* `pgTable('claim_files', …)`: the name the database has. */
const DB_NAME = /^\s*(?<quote>["'`])(?<db>[\w$-]+)\k<quote>/u

/** The tables the list says nobody hears of: the name in the database → the sentence. */
export function excusedTables(project: Checkout): Map<string, string> {
  const tables = tablesOf(project)
  return new Map(
    [...(entriesOf(project) ?? [])]
      .filter(([, { watched }]) => watched === undefined)
      .map(([name, { value }]) => [DB_NAME.exec(tables.get(name)?.text ?? '')?.groups?.db ?? name, value]),
  )
}

/* `syncedAt: timestamp('synced_at')`, `lastSeenAt: timestamp()`: what a program notes of its own work. */
const COLUMN = /(?<![\w$.])(?<key>[\w$]+)\s*:\s*[\w$.]+\(\s*(?:["'](?<name>\w+)["'])?/gu
const STAMP = /(?:^|_)(?:synced|checked|seen)_at$/u
const snake = (key: string): string => key.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`)

const stampsOf = ({ text }: Table): string[] =>
  [...text.matchAll(COLUMN)].flatMap(({ groups }) => {
    const { key = '', name = snake(key) } = groups ?? {}
    return STAMP.test(name) || STAMP.test(snake(key)) ? [key] : []
  })

const noiseOf = (entry: Entry): string =>
  /\bnoise\s*:\s*\[(?<list>[^\]]*)\]/u.exec(optionsOf(entry) ?? '')?.groups?.list ?? ''

/** Stamps of the watched tables that are not named as noise, `orders.syncedAt`, with the place of the entry. */
function loudStamps(project: Checkout): Map<string, string> {
  const tables = tablesOf(project)
  return new Map(
    [...(entriesOf(project) ?? [])].flatMap(([name, entry]) => {
      const table = tables.get(name)
      if (entry.watched === undefined || table === undefined) return []
      const noise = noiseOf(entry)
      return stampsOf(table)
        .filter((key) => !new RegExp(String.raw`["']${key}["']`, 'u').test(noise))
        .map((key): [string, string] => [`${name}.${key}`, entry.place])
    }),
  )
}

/** Watched tables that one function empties and fills again: `orders`, with the places. */
function rewritten(project: Checkout): Map<string, string[]> {
  const watched = new Set([...(entriesOf(project) ?? [])].flatMap(([name, entry]) => (entry.watched ? [name] : [])))
  const found = new Map<string, string[]>()
  if (watched.size === 0) return found
  for (const file of project.files('server/**/*.ts')) {
    const source = project.source(file)
    for (const { table, at: offset } of rewritesOf(source, (name) => watched.has(name))) {
      found.set(table, [...(found.get(table) ?? []), `${file}:${String(lineOf(source.code, offset))}`])
    }
  }
  return found
}

export interface LiveTablesOptions {
  /** Stamps a page shows, so that a change of them is a change, and why: `{ 'orders.checkedAt': 'the list says how old the answer is' }`. */
  shown?: Exceptions
  /** Tables that are emptied and filled again on purpose, and why. */
  rewritten?: Exceptions
}

/**
 * Every table is live, or somebody has said why not. A new table that is in no list changes in silence: its pages show the old rows until they
 * are reloaded, and nothing fails.
 */
export const liveTablesGuard = defineGuard('Live tables', (project, options: LiveTablesOptions = {}) => ({
  async 'every table is watched, or a sentence says why not'() {
    const entries = entriesOf(project)
    if (entries === undefined) {
      const realtime = at(await project.nuxtConfig(), 'stack.realtime')
      return realtime === undefined || realtime === false
        ? []
        : ['nuxt.config.ts: stack.realtime is on, but server/ has no defineTables({ … }): pages hear of no change']
    }
    return [...tablesOf(project)]
      .filter(([name]) => !entries.has(name))
      .map(
        ([name, { place }]) =>
          `${place}: ${name} is not in defineTables: watch(${name}, …), or a sentence why nobody hears of it`,
      )
  },
  'the list names the tables as the schema does'() {
    const tables = tablesOf(project)
    return [...(entriesOf(project) ?? [])].flatMap(([name, { place, watched }]) => {
      if (!tables.has(name)) return [`${place}: ${name}: the schema has no such table, queries name it by this word`]
      const table = watched?.split('.').at(-1)
      return table === undefined || table === name ? [] : [`${place}: ${name} watches ${table}: one word for both`]
    })
  },
  /* A sync that rewrites equal rows with a new stamp tells everybody of all of them. Not silent by itself: a page may show it. */
  'a stamp of a program is noise, or a page shows it'() {
    const { shown = {} } = options
    const stamps = loudStamps(project)
    return [
      ...[...stamps]
        .filter(([name]) => !(name in shown))
        .map(
          ([name, place]) =>
            `${place}: ${name} reads like a stamp of a program, and every new one is told as a change: watch(…, { noise: ['${name.split('.')[1]!}'] }), or liveTables: { shown: { '${name}': 'where it is seen' } }`,
        ),
      ...staleExceptions(shown, stamps.keys()),
    ]
  },
  /* Equal rows written anew cannot be told from new ones. */
  'a watched table is not emptied to be filled again'() {
    const { rewritten: known = {} } = options
    const found = rewritten(project)
    return [
      ...[...found]
        .filter(([name]) => !(name in known))
        .flatMap(([name, places]) =>
          places.map(
            (place) =>
              `${place}: ${name} is deleted and inserted again, which tells of every row though none has changed: delete what is gone, and insert … on conflict do update … where it is distinct`,
          ),
        ),
      ...staleExceptions(known, found.keys()),
    ]
  },
}))
