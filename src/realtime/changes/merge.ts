import { type Circle, type Frame, isCircle, type RowsChanged } from '../protocol.ts'
import { idOf, isWatched, type Tables, type Watched } from './tables.ts'

/* WHAT ONE PASS SAYS: the rows of the log, merged by table and circle. */

export interface ChangesMessage {
  to: readonly Circle[]
  frame: Frame
}

/** A row of the log: the named columns of the rows of one statement, or `null`: any row of the table. */
export type LogRow = readonly [
  tab: string,
  rows: readonly Readonly<Record<string, unknown>>[] | null,
  /** Of the whole table in this pass: how many ms ago its oldest line was written, and how many lines there are. */
  age?: number,
  lines?: number,
]

/** More ids than this are not named: a page reads again anyway. */
const IDS_MAX = 50
/** More messages of one table than this, and all its circles share one without ids. */
const MESSAGES_MAX = 200

const frameOf = (t: string, ids?: readonly string[]): Frame => {
  if (ids === undefined) return { t }
  const d: RowsChanged = { ids }
  return { t, d }
}

const EVERYBODY: readonly Circle[] = ['all']

/** `undefined`: any row of the table. */
export type Ids = ReadonlySet<string> | undefined

/** The ids by circle, or `undefined` when anybody may be concerned. */
function circlesOf(
  watched: Watched,
  lines: readonly LogRow[],
  refuse: (error: unknown) => void,
): Map<Circle, Ids> | undefined {
  const id = idOf(watched)
  const circles = new Map<Circle, Set<string> | undefined>()
  for (const [, rows] of lines) {
    if (rows === null) return undefined
    for (const row of rows) {
      /* A function of the former or of the next version wrote it, before or after a column was named. */
      if (watched.columns.some((column) => !(column in row))) return undefined
      let circlesOfRow: readonly Circle[]
      try {
        circlesOfRow = watched.circlesOf(row)
        const wrong = circlesOfRow.find((circle) => !isCircle(circle))
        if (wrong !== undefined) throw new Error(`"${String(wrong)}" is not a circle`)
      } catch (error) {
        refuse(error)
        return undefined
      }
      for (const circle of circlesOfRow) {
        if (id === undefined) circles.set(circle, undefined)
        else {
          const ids = circles.get(circle) ?? new Set<string>()
          circles.set(circle, ids.add(String(row[id])))
        }
      }
    }
  }
  return circles
}

function messagesOf(name: string, circles: Map<Circle, Ids>): ChangesMessage[] {
  /* Circles that hear of the same rows share a message. */
  const byIds = new Map<string, { to: Circle[]; ids?: readonly string[] }>()
  for (const [circle, found] of circles) {
    const ids = found === undefined || found.size > IDS_MAX ? undefined : [...found].toSorted()
    const key = JSON.stringify(ids) ?? ''
    const same = byIds.get(key)
    if (same === undefined) byIds.set(key, { to: [circle], ...(ids && { ids }) })
    else same.to.push(circle)
  }
  if (byIds.size > MESSAGES_MAX) return [{ to: [...circles.keys()], frame: frameOf(name) }]
  return [...byIds.values()].map(({ to, ids }) => ({ to, frame: frameOf(name, ids) }))
}

/** `refuse`: `circlesOf` of the project threw or named no circle; everybody is told then, nobody is left with old data. */
export function mergeChanges(
  tables: Tables,
  lines: readonly LogRow[],
  refuse: (name: string, error: unknown) => void,
): ChangesMessage[] {
  return [...Map.groupBy(lines, ([tab]) => tab)].flatMap(([name, own]) => {
    const entry = tables[name]
    /* The trigger is of the former version or of the next one. */
    if (entry === undefined || !isWatched(entry)) return []
    const circles = circlesOf(entry, own, (error) => {
      refuse(name, error)
    })
    return circles === undefined ? [{ to: EVERYBODY, frame: frameOf(name) }] : messagesOf(name, circles)
  })
}

/** The ids of the changed rows by table, for a pod that keeps rows in its memory. */
export function idsByTable(tables: Tables, lines: readonly LogRow[]): Map<string, readonly string[] | undefined> {
  return new Map(
    [...Map.groupBy(lines, ([tab]) => tab)].map(([name, own]) => {
      const entry = tables[name]
      const id = entry === undefined || !isWatched(entry) ? undefined : idOf(entry)
      const values = own.flatMap(
        ([, rows]) => rows?.map((row) => (id === undefined ? undefined : row[id])) ?? [undefined],
      )
      return [name, values.includes(undefined) ? undefined : [...new Set(values.map(String))]]
    }),
  )
}
