import { at, type Checkout } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { findCalls, lineOf, valueEnd } from './source.ts'

/* `export const claims = pgTable(…)`, `snakeCase.table(…)`, `schema.table(…)`. */
const TABLE = /\bconst\s+(?<name>[\w$]+)\s*=\s*(?:pgTable|[\w$]+\.table)\s*\(/gu

interface Entry {
  place: string
  /** The table inside `watch(…)`; without it there is a sentence. */
  watched: string | undefined
  /** What stands instead of `watch(…)`, without its quotes. */
  sentence: string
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
          const watched = /:\s*watch\s*\(\s*(?<table>[\w$.]+)/u.exec(text)?.groups?.table
          const offset = start + text.indexOf(`${quote}${name}`)
          const value = text.slice(text.indexOf(':') + 1).trim()
          const sentence = value.replace(/^(?<quote>["'`])(?<said>.*)\k<quote>$/su, '$<said>')
          entries.set(name, { place: `${file}:${String(lineOf(source.code, offset))}`, watched, sentence })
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

/* `pgTable('claim_files', …)`: the name the database has. */
const DB_NAME = /^\s*(?<quote>["'`])(?<db>[\w$-]+)\k<quote>/u

/** The tables the list says nobody hears of: the name in the database → the sentence. */
export function excusedTables(project: Checkout): Map<string, string> {
  const names = new Map(
    project.files('server/**/*.ts').flatMap((file) => {
      const { bare, code } = project.source(file)
      return [...bare.matchAll(TABLE)].map((found): [string, string | undefined] => [
        found.groups!.name!,
        DB_NAME.exec(code.slice(found.index + found[0].length))?.groups?.db,
      ])
    }),
  )
  return new Map(
    [...(entriesOf(project) ?? [])]
      .filter(([, { watched }]) => watched === undefined)
      .map(([name, { sentence }]) => [names.get(name) ?? name, sentence]),
  )
}

const tablesOf = (project: Checkout): Map<string, string> =>
  new Map(
    project.files('server/**/*.ts').flatMap((file) => {
      const source = project.source(file)
      return [...source.bare.matchAll(TABLE)].map(({ groups, index }): [string, string] => [
        groups?.name ?? '',
        `${file}:${String(lineOf(source.code, index))}`,
      ])
    }),
  )

/**
 * Every table is live, or somebody has said why not. A new table that is in no list changes in silence: its pages show the old rows until they
 * are reloaded, and nothing fails.
 */
export const liveTablesGuard = defineGuard('Live tables', (project) => ({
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
        ([name, place]) =>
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
}))
