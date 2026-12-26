/* What every piece of the server part shares. Loads in `bun test`: no virtual modules, the build hands the news over (`provideBuild`). */

import type { Ability, SessionUser } from '../access/index.ts'
import { isDatabaseQueryFailure } from '../postgres/errors.ts'
import { CAUSE_DEPTH } from '../postgres/root-cause.ts'
import { isUnstorableText } from '../postgres/sql-state.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import type { Storage } from '../storage/index.ts'
import type { UploadsDatabase } from '../uploads/index.ts'
import { CARDS, type NewsCard, type NewsEntry, type NewsFile, type VoiceState, type VoiceSummary } from './types.ts'

export const logger = createLogger('voice')

/** A drizzle database over postgres.js or Bun.SQL, as `/uploads` takes it. */
export type VoiceDatabase = UploadsDatabase

export type TransactionOf<Db extends VoiceDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

/** A person as the project knows them. */
export interface VoicePersonRecord {
  id: string
  name: string | null
  email?: string | undefined
  /** Beside the name: a company, a salon. */
  note?: string | null | undefined
}

/** What `tell` hands to a letter or to Telegram. */
export interface VoiceNotice {
  person: string
  title: string
  text: string
  /** Inside the portal: the menu opens the panel on the message. */
  path: string
}

export interface VoiceOptions<Db extends VoiceDatabase = VoiceDatabase> {
  db: Db
  /** The name answers are signed with: «Команда портала». */
  team: string
  /** Names and addresses of these persons; one missing from the answer is no longer in the portal. */
  people: (ids: string[]) => Promise<readonly VoicePersonRecord[]>
  /** Who reads and answers the messages. */
  answers: Ability
  /** Who shows an entry to everyone in a window; `answers` by default. */
  announces?: Ability
  /** The names of audiences a person belongs to, for `for` of a news file. Asked once a request. */
  audiences?: (user: SessionUser) => readonly string[] | Promise<readonly string[]>
  /** Without it, no files. */
  storage?: Storage
  /** Hands a letter or a Telegram message over in the same transaction: a throw leaves the answer untold, and it is tried again. */
  tell?: (tx: TransactionOf<Db>, notice: VoiceNotice) => unknown
  /** The project's live signal; those who answer are named by `'team'`. */
  changed?: (personIds: string[]) => unknown
  /** Messages and replies of a person an hour, 10 by default. */
  limit?: number
}

/** What the build knows: the slug of the project and its news, the newest first. */
export interface VoiceBuild {
  project: string
  news: readonly NewsFile[]
}

export const build: VoiceBuild = { project: '', news: [] }

export function provideBuild(value: VoiceBuild): void {
  Object.assign(build, value)
}

export const entryOf = (version: string): NewsFile | undefined => build.news.find((entry) => entry.version === version)

/** A person's id as the tables hold it: a project's own may be a number. */
export const personOf = ({ id }: { id: string | number }): string => String(id)

/** The kind of a failure for the log: its text may quote what people wrote or where it was sent. */
export const kindOf = (error: unknown): string => (error instanceof Error ? error.name : typeof error)

/** The entries this person may see, the newest first. */
export async function newsFor(user: SessionUser, audiences: VoiceOptions['audiences']): Promise<readonly NewsFile[]> {
  const names = new Set(await audiences?.(user))
  return build.news.filter((entry) => entry.for.length === 0 || entry.for.some((name) => names.has(name)))
}

export const cardOf = ({ version, date, title, line, to, try: words }: NewsFile): NewsCard => ({
  version,
  date,
  title,
  line,
  ...(to !== undefined && { to }),
  ...(words !== undefined && { try: words }),
})

export const fullOf = (file: NewsFile): NewsEntry => ({ ...cardOf(file), html: file.html })

/** What the card of the menu may need, whatever pages the menu has: of every page the entries lead to the newest `CARDS`, as many that lead
 *  nowhere, and how many there are of each. `entries` are the newest first, and so is the answer. */
export function summaryNews(entries: readonly NewsFile[]): Pick<VoiceSummary, 'news' | 'totals'> {
  const counts = new Map<string | null, number>()
  const news: NewsCard[] = []
  for (const entry of entries) {
    const to = entry.to ?? null
    const count = (counts.get(to) ?? 0) + 1
    counts.set(to, count)
    if (count <= CARDS) news.push(cardOf(entry))
  }
  return { news, totals: Array.from(counts, ([to, count]) => ({ to, count })) }
}

/** A change the project's session hears of from the pod's log. */
export interface Change {
  id: number
  path: string
  what: 'message' | 'reply' | 'transcript'
  state: VoiceState
  /** Recordings of the message and its replies that nobody has read yet. */
  voice: number
}

/* A plain line, not a logger call: the form is read by a machine, and it never carries a word, a name or an address of a person. */
export function printLine({ id, path, what, state, voice }: Change): void {
  const { project } = build
  const line = {
    key: `${project}/${String(id)}`,
    project,
    id,
    page: path.replace(/[?#].*$/su, ''),
    what,
    state: state === 'open' || state === 'taken' ? state : 'closed',
    voice,
  }
  process.stdout.write(`people-voice ${JSON.stringify(line)}\n`)
}

/** The project's live signal; a failure of it is no failure of the change. */
export async function signal(changed: VoiceOptions['changed'], personIds: string[]): Promise<void> {
  try {
    await changed?.(personIds)
  } catch (error) {
    logger.warn('сигнал об изменении не отправлен', { error: kindOf(error) })
  }
}

/** SQLSTATE, or the driver's own code of a lost connection. */
export function codeOf(error: unknown): string | undefined {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    const found = ['errno' in link ? link.errno : undefined, 'code' in link ? link.code : undefined].find(
      (value) => typeof value === 'string',
    )
    if (found !== undefined) return found
    link = link.cause
  }
  return undefined
}

/* The text of a failed drizzle query is the query with its values, here the words of a person: only the code of the failure and the places of
   the stack may leave the process. A character the database does not store stays as it is, the wrappers answer 400 to it. */
function withoutValues(error: unknown): unknown {
  if (!isDatabaseQueryFailure(error) || isUnstorableText(error)) return error
  const code = codeOf(error)
  const clean = Object.assign(new Error(`voice: запрос к базе не выполнен (${code ?? 'без кода'})`), { code })
  const stack = error instanceof Error ? error.stack : undefined
  const frames = stack?.split('\n').filter((line) => /^\s+at /u.test(line)) ?? []
  clean.stack = [`Error: ${clean.message}`, ...frames].join('\n')
  return clean
}

/** Runs the work; a failure of the database comes out without the values of its query. */
export async function quiet<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    throw withoutValues(error)
  }
}
