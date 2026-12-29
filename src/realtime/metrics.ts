/* WHAT A PORTAL AND ITS TABS TELL OF THEMSELVES. A portal is scraped by nobody: a tab hands its sums over with the pass it asks for anyway, a
   pod adds them to its own and gives all to the gate every 15 s (`stats.ts`), and the gate shows them as `realtime_<name>{portal="…"}`.

   ONE MORE COUNTER is one line in this table and one where it happens:

       lists_shared: { kind: 'count', help: 'Lists answered by a run somebody else had asked for.', labels: [['route', OPEN]] },

       count('lists_shared', 1, route)              // anywhere on the server, `./stats.ts`
       sums.count('marks', 1, 'merged')             // anywhere in the tab, `./client/sums.ts`; the line has `most`

   The gate goes out first: a name it does not know is left out and counted. Labels come from code alone: never a person, a record, an
   address with an id or a text. Every value is added up with `sum`, whichever pod and whichever gate it went through. */

import { BOUNDS, type Sum } from './sums.ts'

/** The word is not known here: a table, a topic, a route as it is declared. Many of them, and the rest of a portal's go into `other`. */
export const OPEN = 'open'

export interface Entry {
  /** `count`: it grows. `time`: a histogram of seconds. `mean`: a sum and how many times it was measured. */
  kind: 'count' | 'time' | 'mean'
  help: string
  labels: readonly (readonly [name: string, words: readonly string[] | typeof OPEN])[]
  /** Said by a tab: the most that one report may bring, for nine minutes of its life. Without it a tab has no say. */
  most?: number
}

const LINES = ['usual', 'dear'] as const

export const TABLE = {
  tab_seconds: {
    kind: 'count',
    help: 'Seconds tabs were open. asleep: hidden ones without a connection, by the count of their neighbours.',
    labels: [['state', ['visible', 'hidden', 'asleep']]],
    most: 1200,
  },
  tab_old_seconds: {
    kind: 'count',
    help: 'Seconds a visible tab showed what it knew to be old.',
    labels: [],
    most: 1200,
  },
  marks: {
    kind: 'count',
    help: 'Messages heard by tabs. read: caused a read, merged: a read was waiting already, pushed: the pod sends what has changed, idle: nothing on the screen is made of it, applied: carried its data.',
    labels: [['outcome', ['read', 'merged', 'pushed', 'idle', 'applied']]],
    most: 20_000,
  },
  connects: {
    kind: 'count',
    help: 'Connections of tabs, by what ended the former one.',
    labels: [
      ['reason', ['first', 'network', 'silence', 'return', 'rollout', 'rights', 'server']],
      ['transport', ['websocket', 'http_stream', 'sse']],
    ],
    most: 100,
  },
  losses: {
    kind: 'count',
    help: 'Tabs that had to read the screen again. told: by @resync, history: away for longer than it is kept, start: something came between the first read and the connection.',
    labels: [['reason', ['told', 'history', 'start']]],
    most: 100,
  },
  behind: {
    kind: 'time',
    help: 'How long a tab was marked as behind.',
    labels: [],
    most: 100,
  },
  fresh: {
    kind: 'time',
    help: 'From the commit: told by the pod, heard by the tab, on the screen.',
    labels: [['stage', ['told', 'heard', 'screen']]],
    most: 500,
  },
  tab_reports: {
    kind: 'count',
    help: 'Reports of tabs. cut: more than a tab can have lived through, or words that do not exist. refused: too many of one session.',
    labels: [['result', ['taken', 'cut', 'refused']]],
  },
  reads: {
    kind: 'count',
    help: 'Reads caused by messages. brought: set against the state the tab has named; unknown: it had none, or the answer has no state.',
    labels: [
      ['route', OPEN],
      ['brought', ['new', 'same', 'unknown']],
    ],
  },
  runs: {
    kind: 'count',
    help: 'Times the work for these reads was done: one run may answer many. sessions: the sessions of many read together.',
    labels: [['route', OPEN]],
  },
  run_seconds: { kind: 'count', help: 'Time of these runs, without the wait for a turn.', labels: [['route', OPEN]] },
  run_database_seconds: {
    kind: 'count',
    help: 'Time of the statements of these runs, the wait for a free connection included; those at the same time are added up.',
    labels: [['route', OPEN]],
  },
  answers: {
    kind: 'count',
    help: 'How reads of live queries were answered, clicks among them. forgotten: whole, because the pod did not know the state of the tab. gone: the tab had left before its turn.',
    labels: [['how', ['same', 'difference', 'whole', 'forgotten', 'gone']]],
  },
  answer_length: {
    kind: 'count',
    help: 'Characters of the answers to reads with a state, before compression: sent, and spared by a difference or by no answer at all.',
    labels: [['part', ['sent', 'spared']]],
  },
  line_wait: {
    kind: 'time',
    help: 'How long a read caused by a message, or a run, waited for a place; run: a read for the run that answers it.',
    labels: [['line', [...LINES, 'run']]],
  },
  line_busy_seconds: { kind: 'count', help: 'Seconds the places of the line were taken.', labels: [['line', LINES]] },
  line_place_seconds: {
    kind: 'count',
    help: 'Seconds all the places of the line were there.',
    labels: [['line', LINES]],
  },
  changes: {
    kind: 'count',
    help: 'Lines of the log of changes that were told, before they were merged into messages.',
    labels: [['table', OPEN]],
  },
  told_everybody: {
    kind: 'count',
    help: 'Tables whose change went to everybody because it was not known whom it concerns. any: truncate or a failed trigger, circles: circlesOf failed, column: a trigger of another version, many: over the bound, full: the gate had no room, or has refused, owner: a child row whose parent is not known.',
    labels: [
      ['table', OPEN],
      ['reason', ['any', 'circles', 'column', 'many', 'full', 'owner']],
    ],
  },
  resyncs: {
    kind: 'count',
    help: 'Orders to read everything again. debt: the gate was away, late: the reader of the log was, moved: the database answers from another server, foreign: from a copy, engine: Valkey was, said by the gate.',
    labels: [['reason', ['debt', 'late', 'moved', 'foreign', 'engine']]],
  },
  calls_lost: {
    kind: 'count',
    help: 'Calls of the portal the gate has not carried out. silent: no answer, full: no room for it now, barred: the key or the call is not known, refused: the call is wrong.',
    labels: [['why', ['silent', 'full', 'barred', 'refused']]],
  },
  passes: {
    kind: 'count',
    help: 'Answers to a tab that asked for a pass. refused: no session or no right, silent: the gate or the sessions did not answer.',
    labels: [
      ['of', ['connection', 'item', 'stream']],
      ['result', ['given', 'refused', 'silent', 'failed']],
    ],
  },
  memory_drops: {
    kind: 'count',
    help: 'Reads before which a pod dropped the rows it keeps in its memory: in a second it was not proven that they are not old.',
    labels: [],
  },
  log_behind: { kind: 'time', help: 'Age of the oldest change not told yet, looked at by every pod.', labels: [] },
  log_bytes: { kind: 'mean', help: 'Size of the log of changes with its index.', labels: [] },
  log_age_seconds: { kind: 'mean', help: 'Age of the oldest line of the log.', labels: [] },
  log_horizon_seconds: {
    kind: 'mean',
    help: 'How long the oldest transaction of the database server is open, and whose it is.',
    labels: [['holder', ['nobody', 'own', 'neighbour', 'replica']]],
  },
} as const satisfies Record<string, Entry>

const entries: Readonly<Record<string, Entry | undefined>> = TABLE
export const entryOf = (name: string): Entry | undefined => (Object.hasOwn(entries, name) ? entries[name] : undefined)

export const isTime = (name: string): boolean => entryOf(name)?.kind === 'time'

const LENGTH = { count: 1, mean: 2, time: BOUNDS.length + 2 } as const

/** What is known by the table: the entry, its labels and numbers that may be added. Anything else is not a sum of ours. */
export function readSum(sum: unknown): { name: string; entry: Entry; labels: string[]; values: number[] } | undefined {
  if (!Array.isArray(sum)) return undefined
  const [key, values]: unknown[] = sum
  if (typeof key !== 'string' || !Array.isArray(values)) return undefined
  const [name = '', ...labels] = key.split(' ')
  const entry = entryOf(name)
  if (entry === undefined || labels.length !== entry.labels.length || values.length > LENGTH[entry.kind])
    return undefined
  if (!entry.labels.every(([, words], at) => words === OPEN || words.includes(labels[at]!))) return undefined
  if (!values.every((value): value is number => typeof value === 'number' && value >= 0 && value < 1e12))
    return undefined
  return { name, entry, labels, values }
}

/* A tab that was behind all night is one hour behind. */
export const LONGEST = 3600

/** A report of a tab, held to what one can have lived through since the last one. An old tab says words of its own, a broken one anything. */
export function readReport(sums: readonly Sum[]): { sums: Sum[]; isCut: boolean } {
  const taken: Sum[] = []
  const left = new Map<string, number>()
  let isCut = false
  for (const sum of sums) {
    const { name = '', entry, labels, values } = readSum(sum) ?? {}
    if (entry?.most === undefined || labels === undefined || values === undefined) {
      isCut = true
      continue
    }
    /* All labels of one name together. Of a histogram it is the observations that are bounded, and their sum with them. */
    const isHistogram = entry.kind === 'time'
    const said = isHistogram ? values.slice(1).reduce((total, each) => total + each, 0) : values[0]!
    const free = left.get(name) ?? entry.most
    const isMuch = said > free || (isHistogram && (said === 0 || values[0]! > said * LONGEST))
    left.set(name, Math.max(0, free - said))
    isCut ||= isMuch
    if (!isMuch) taken.push([sum[0], values])
    else if (!isHistogram && free > 0) taken.push([sum[0], [free]])
  }
  return { sums: taken, isCut }
}
