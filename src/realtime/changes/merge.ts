import { type Circle, type Frame, isCircle, isOpenItems, MESSAGE_BYTES_MAX, type RowsChanged } from '../protocol.ts'
import { circlesWithoutId, openItemsOf } from './bulk.ts'
import { IDS_MAX as ROWS_MAX, VALUES_MAX } from './schema.ts'
import { idOf, isWatched, type Tables, type Watched } from './tables.ts'

/* WHAT ONE PASS SAYS: the rows of the log, merged by table and circle. */

export interface ChangesMessage {
  to: readonly Circle[]
  frame: Frame
  /** The same through all repeats: what the gate has heard already is not told twice. */
  key?: string
}

/** What became of a message. `told`: written; `full`: the gate has no room for it now; `lost`: not known, to be said again with the same key;
 *  `refused`: it cannot be told as it is. */
export type Fate = 'told' | 'full' | 'lost' | 'refused'

/** A row of the log: the named columns of the rows of one statement, of a bulk without the id; `[]`: too many to be named; `null`: any row. */
export type LogRow = readonly [
  tab: string,
  rows: readonly Readonly<Record<string, unknown>>[] | null,
  /** Of the whole table in this pass: how many times it was written to, and how many ms ago the first of them was. */
  lines?: number,
  age?: number,
]

/** Why a table is told to everybody. `any`: a truncate, or a trigger that has failed; `circles`: `circlesOf` has; `column`: a trigger of
 *  another version, or of a table this one does not know; `many`: over the bound; `full`: the gate had no room, or has refused. */
export type Reason = 'any' | 'circles' | 'column' | 'many' | 'full'
export type Everybody = (table: string, reason: Reason, error?: unknown) => void

/** More ids than this are not named: a page reads again anyway. */
const IDS_MAX = 50
/** More messages of one table than this, and all its circles share one without ids. */
const MESSAGES_MAX = 200
/** Circles of one pass, of all its tables together: more is everybody. */
const CIRCLES_MAX = VALUES_MAX

const frameOf = (t: string, ids?: readonly string[]): Frame => {
  if (ids === undefined) return { t }
  const d: RowsChanged = { ids }
  return { t, d }
}

const EVERYBODY: readonly Circle[] = ['all']

/** `undefined`: any row of the table. */
export type Ids = ReadonlySet<string> | undefined

/** The ids by circle, or why anybody may be concerned. */
function circlesOf(
  watched: Watched,
  lines: readonly LogRow[],
  wrong: (circle: unknown) => void,
): Map<Circle, Ids> | Reason {
  const id = idOf(watched)
  const others = watched.columns.filter((column) => column !== id)
  const rows: Readonly<Record<string, unknown>>[] = []
  if (lines.some(([, own]) => own === null)) return 'any'
  if (lines.some(([, own]) => own?.length === 0)) return 'many'
  for (const [, own] of lines) for (const row of own ?? []) rows.push(row)
  /* A function of the former or of the next version wrote it, before or after a column was named. */
  if (rows.some((row) => others.some((column) => !(column in row)))) return 'column'
  /* Many small statements come to the same as one big. */
  const isBulk = id !== undefined && new Set(rows.map((row) => row[id])).size > ROWS_MAX
  const circles = new Map<Circle, Set<string> | undefined>()
  for (const row of rows) {
    const isKnown = id !== undefined && id in row
    let circlesOfRow: readonly Circle[] | undefined
    if (id === undefined || isKnown) {
      /* Nobody can be in a circle the gate refuses, `group/two words`: a name somebody has typed must not have everybody read. */
      circlesOfRow = watched.circlesOf(row).filter((circle) => {
        if (!isCircle(circle)) wrong(circle)
        return isCircle(circle)
      })
      if (isBulk) circlesOfRow = openItemsOf(circlesOfRow, row[id])
    } else circlesOfRow = circlesWithoutId(watched, id, row)
    if (circlesOfRow === undefined) return 'many'
    for (const circle of circlesOfRow) {
      if (!isKnown || isOpenItems(circle)) circles.set(circle, undefined)
      else if (circles.has(circle)) circles.get(circle)?.add(String(row[id]))
      else circles.set(circle, new Set([String(row[id])]))
    }
  }
  return circles
}

function messagesOf(name: string, circles: Map<Circle, Ids>): ChangesMessage[] {
  /* Circles that hear of the same rows share a message. */
  /* Long keys are many bytes, and the gate refuses a message that is too long. */
  const namedOf = (found: Ids): readonly string[] | undefined => {
    if (found === undefined || found.size > IDS_MAX) return undefined
    const ids = [...found].toSorted()
    return Buffer.byteLength(JSON.stringify(frameOf(name, ids))) > MESSAGE_BYTES_MAX ? undefined : ids
  }
  const byIds = new Map<string, { to: Circle[]; ids?: readonly string[] }>()
  for (const [circle, found] of circles) {
    const ids = namedOf(found)
    const key = JSON.stringify(ids) ?? ''
    const same = byIds.get(key)
    if (same === undefined) byIds.set(key, { to: [circle], ...(ids && { ids }) })
    else same.to.push(circle)
  }
  if (byIds.size > MESSAGES_MAX) return [{ to: [...circles.keys()], frame: frameOf(name) }]
  return [...byIds.values()].map(({ to, ids }) => ({ to, frame: frameOf(name, ids) }))
}

/** Nobody is left with old data: a table of which it is not known whom it concerns is told to all, and `everybody` hears why. Over the
 *  bound of one pass it is the tables with the most circles. */
export function mergeChanges(
  tables: Tables,
  lines: readonly LogRow[],
  everybody: Everybody,
  wrong: (table: string, circle: unknown) => void,
): ChangesMessage[] {
  interface Found {
    name: string
    circles: Map<Circle, Ids> | Reason
    size: number
    error?: unknown
  }
  const found = [...Map.groupBy(lines, ([tab]) => tab)].flatMap(([name, own]): Found[] => {
    const entry = tables[name]
    /* A rollout: the trigger is of the next version, whose tabs are here already. A tab that does not know the name passes it by. */
    if (entry === undefined || !isWatched(entry)) return [{ name, circles: 'column', size: 1 }]
    try {
      const circles = circlesOf(entry, own, (circle) => wrong(name, circle))
      return [{ name, circles, size: typeof circles === 'string' ? 1 : circles.size }]
    } catch (error) {
      return [{ name, circles: 'circles', size: 1, error }]
    }
  })
  let sum = 0
  return found
    .toSorted((one, other) => one.size - other.size)
    .flatMap(({ name, circles, size, error }) => {
      sum += size
      if (typeof circles !== 'string' && sum <= CIRCLES_MAX) return messagesOf(name, circles)
      everybody(name, typeof circles === 'string' ? circles : 'many', error)
      return [{ to: EVERYBODY, frame: frameOf(name) }]
    })
}

/** The ids of the changed rows by table, for a pod that keeps rows in its memory. */
export function idsByTable(tables: Tables, lines: readonly LogRow[]): Map<string, readonly string[] | undefined> {
  return new Map(
    [...Map.groupBy(lines, ([tab]) => tab)].map(([name, own]) => {
      const entry = tables[name]
      const id = entry === undefined || !isWatched(entry) ? undefined : idOf(entry)
      const values = own.flatMap(([, rows]) => (rows?.length ? rows.map((row) => id && row[id]) : [undefined]))
      return [name, values.includes(undefined) ? undefined : [...new Set(values.map(String))]]
    }),
  )
}
