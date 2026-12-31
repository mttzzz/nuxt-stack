/* FINDINGS ARE REDUCED TO CAUSES, AND CAUSES ARE CHECKED AGAINST THE FILE OF KNOWN ONES. A hundred table rows are one cause. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Finding } from './browser/api.ts'

/** Who looked: the end of each e2e test, the page crawl, or the crawl on devices with iOS. */
export type Source = 'e2e' | 'inspect' | 'ios'

/** A finding and where it occurred. */
export interface Seen extends Finding {
  /** Page: `/orders/[id]`. */
  page: string
  /** What it was viewed with: `телефон`, `1280 px`. */
  step: string
  /** Command that will show this place again. */
  look: string
}

export interface Cause {
  /**
   * Rule, page and place in the markup: no text, numbers or ids, so it is the same tomorrow. `*` instead of the page is for what
   * is recognizable without it: an element with `data-testid`, a menu, a request, a color pair.
   */
  key: string
  /** One sentence for a human. */
  text: string
  /** Number of places. */
  weight: number
  look: string
  pages: string[]
  steps: string[]
  /** A picture of one of the places, a path from the project root; only for a new cause that has an element. */
  picture?: string
  /** From the known findings file: why it is not being fixed. If absent, the finding is new. */
  reason?: string
}

/** Run result: read by a human and by whoever triages the nightly runs. */
export interface Report {
  /** Everything that had to be inspected was inspected. Otherwise the absence of a finding means nothing. */
  isComplete: boolean
  /** Number of pages inspected. */
  pages: number
  /** What could not be inspected and why. */
  failures: string[]
  causes: Cause[]
  /** Entries of the known findings file that a full run did not encounter. */
  stale: string[]
  /** Crawl steps that found nothing to do on any page: the portal has, say, no tabs, or the inspection did not recognize them. */
  untried?: string[]
  /** Crawl only, with live messages: worth a look, no defect. */
  notes?: string[]
}

/** Entry of the known findings file; the entry name is the cause's `key`, `*` in it means any page. */
export interface KnownEntry {
  text: string
  /** Who sees it: a full run of the same kind that does not encounter it will ask to remove the entry. */
  by: Source
  /** Why this is not being fixed. Without a reason the entry has no effect. */
  reason: string
}

/** The file is also edited by hand: an entry may consist of a reason only. */
export type Known = Record<string, Partial<KnownEntry>>

export const KNOWN_FILE = 'test/known-findings.json'
export const REPORTS = '.tmp/inspect'

const ANY_PAGE = '*'
const joined = (rule: string, page: string, kind: string): string => [rule, page, kind].join(' | ')
export const keyOf = ({ rule, kind, isShared }: Finding, page: string): string =>
  joined(rule, isShared ? ANY_PAGE : page, kind)
/* An entry for this page or for all pages. */
const entryKeys = (one: Finding, page: string): string[] => [keyOf(one, page), joined(one.rule, ANY_PAGE, one.kind)]

/** Why a finding of the page is not being fixed; `undefined` for a new one. */
export const reasonFor = (one: Finding, page: string, known: Known): string | undefined =>
  entryKeys(one, page)
    .map((entry) => known[entry]?.reason?.trim())
    .find(Boolean)

/** `known` is for naming the reasons why a finding is not being fixed. */
export function causesOf(seen: readonly Seen[], known: Known = {}): Cause[] {
  return [...Map.groupBy(seen, (one) => keyOf(one, one.page))]
    .map(([key, places]) => {
      const [first] = places as [Seen]
      const byPage = Map.groupBy(places, ({ page }) => page)
      /* The same spot is visible both on phone and on desktop: count where there are more of them. */
      const counts = [...byPage.values()].map((onPage) =>
        Math.max(...[...Map.groupBy(onPage, ({ step }) => step).values()].map(({ length }) => length)),
      )
      const { rule, where, what, look } = first
      const reason = reasonFor(first, first.page, known)
      const picture = places.find((one) => one.picture !== undefined)?.picture
      return {
        key,
        text: `${rule}: ${[where, what].filter(Boolean).join(' — ')}`,
        weight: counts.reduce((sum, count) => sum + count, 0),
        look,
        pages: [...byPage.keys()].toSorted(),
        steps: [...new Set(places.map(({ step }) => step))],
        ...(picture !== undefined && { picture }),
        ...(reason !== undefined && { reason }),
      }
    })
    .toSorted((a, b) => a.key.localeCompare(b.key, 'ru'))
}

export const newOf = (causes: readonly Cause[]): Cause[] => causes.filter(({ reason }) => reason === undefined)

/** No file means `undefined`: the findings are only in the report. */
export function readKnown(root = process.cwd()): Known | undefined {
  const file = join(root, KNOWN_FILE)
  if (!existsSync(file)) return undefined
  try {
    const known: Known = JSON.parse(readFileSync(file, 'utf8'))
    return known
  } catch (cause) {
    throw new Error(`${KNOWN_FILE}: это не JSON`, { cause })
  }
}

/* Entries that a full run did not come across. */
function staleKeys(seen: readonly Seen[], known: Known, by: Source): string[] {
  const met = new Set(seen.flatMap((one) => entryKeys(one, one.page)))
  return Object.keys(known).filter((key) => known[key]!.by === by && !met.has(key))
}

export function reportOf(
  seen: readonly Seen[],
  known: Known,
  { by, ...run }: Omit<Report, 'causes' | 'stale'> & { by: Source },
): Report {
  return { ...run, causes: causesOf(seen, known), stale: run.isComplete ? staleKeys(seen, known, by) : [] }
}

/** The same markup on this many pages is a shared component: one entry is enough for all of them. */
const SHARED_FROM = 3

/** The file after a run: new items get an empty reason, a human writes it; seen ones stay untouched, a full run removes gone ones. */
export function updateKnown(
  seen: readonly Seen[],
  known: Known,
  { by, isComplete, root = process.cwd() }: { by: Source; isComplete: boolean; root?: string },
): void {
  const gone = new Set(isComplete ? staleKeys(seen, known, by) : [])
  const kept = Object.entries(known).filter(([key]) => !gone.has(key))
  const fresh = newOf(causesOf(seen, known)).filter(({ key }) => !(key in known))
  const everywhere = (key: string): string => key.replace(/ \| \S+ \| /u, ` | ${ANY_PAGE} | `)
  const added = [...Map.groupBy(fresh, ({ key }) => everywhere(key))].flatMap(([shared, causes]) =>
    (causes.length < SHARED_FROM ? causes : [{ ...causes[0]!, key: shared }]).map(
      ({ key, text }): [string, KnownEntry] => [key, { text, by, reason: '' }],
    ),
  )
  const entries = [...kept, ...added].toSorted(([a], [b]) => a.localeCompare(b, 'ru'))
  writeJson(join(root, KNOWN_FILE), Object.fromEntries(entries))
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}
