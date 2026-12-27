/* The messages and their correspondence: how they are written and how they go over the wire. */

import { and, type AnyColumn, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, type SQL, sql } from 'drizzle-orm'

import { createAppError, notFoundAppError } from '../errors/server.ts'
import {
  type Change,
  entryOf,
  personOf,
  printLine,
  type TransactionOf,
  type VoiceDatabase,
  type VoiceOptions,
} from './core.ts'
import { files, fulfilled, messages, replies } from './schema.ts'
import type {
  InboxMessage,
  InboxPage,
  SendBody,
  VoiceFile,
  VoiceMessage,
  VoicePerson,
  VoiceRecording,
  VoiceReply,
  VoiceState,
} from './types.ts'

const OWN_MESSAGES = 100
const INBOX_PAGE = 30
const NOT_FOUND = 'Сообщение не найдено'
const HOUR_AGO = sql`now() - interval '1 hour'`

type MessageRow = typeof messages.$inferSelect
type ReplyRow = typeof replies.$inferSelect
type FileRow = typeof files.$inferSelect
type Tx = TransactionOf<VoiceDatabase>

/** An uploaded file that goes with a message or a reply. */
export interface AttachedFile {
  key: string
  name: string
  type: string
  size: number
  recording?: VoiceRecording | undefined
}

function toFile({ id, name, type, size, seconds, peaks, transcript, failed }: FileRow): VoiceFile {
  return {
    id,
    name,
    type,
    size,
    ...(seconds !== null && {
      recording: { seconds, peaks: peaks ?? [], transcript, ...(failed && { isUnreadable: true }) },
    }),
    url: `/api/voice/files/${id}`,
  }
}

function toReply(row: ReplyRow, attached: readonly FileRow[]): VoiceReply {
  const entry = row.newsVersion === null ? undefined : entryOf(row.newsVersion)
  return {
    id: row.id,
    from: row.isTeam ? 'team' : 'person',
    /* The entry may have left the build since: the reply still says something. */
    text: row.newsVersion !== null && entry === undefined && row.text === '' ? 'Сделано в обновлении' : row.text,
    files: attached.map(toFile),
    at: row.createdAt.toISOString(),
    ...(entry && { news: { version: entry.version, date: entry.date, title: entry.title } }),
    ...(row.quoted !== null && { quoted: row.quoted }),
    ...(row.page !== null && { page: row.page }),
    ...(row.path !== null && { path: row.path }),
    ...(row.isTeam && { isUnread: row.readAt === null }),
    ...(row.sentAs !== null && { key: row.sentAs }),
  }
}

/** The rows with their replies and files, in two more queries for the whole page. */
async function toMessages(db: VoiceDatabase, rows: MessageRow[]): Promise<VoiceMessage[]> {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const [all, attached] = await Promise.all([
    db.select().from(replies).where(inArray(replies.messageId, ids)).orderBy(asc(replies.id)),
    db.select().from(files).where(inArray(files.messageId, ids)).orderBy(asc(files.position)),
  ])
  const byMessage = Map.groupBy(all, (reply) => reply.messageId)
  const ofReply = Map.groupBy(attached, (file) => file.replyId)
  const ofMessage = Map.groupBy(ofReply.get(null) ?? [], (file) => file.messageId)
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    page: row.page,
    state: row.state,
    at: row.createdAt.toISOString(),
    ...(row.takenAt && { takenAt: row.takenAt.toISOString() }),
    ...(row.sentAs !== null && { key: row.sentAs }),
    files: ofMessage.get(row.id)?.map(toFile) ?? [],
    replies: byMessage.get(row.id)?.map((reply) => toReply(reply, ofReply.get(reply.id) ?? [])) ?? [],
  }))
}

/** The person's own messages, the newest first. */
export async function ownMessages(db: VoiceDatabase, person: string): Promise<VoiceMessage[]> {
  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.person, person))
    .orderBy(desc(messages.id))
    .limit(OWN_MESSAGES)
  return toMessages(db, rows)
}

export async function ownMessage(db: VoiceDatabase, id: number): Promise<VoiceMessage> {
  const [message] = await toMessages(db, await db.select().from(messages).where(eq(messages.id, id)))
  if (message === undefined) throw notFoundAppError(NOT_FOUND)
  return message
}

/** The messages as those who answer see them: with their authors, asked for in one call. */
async function toInbox(db: VoiceDatabase, people: VoiceOptions['people'], rows: MessageRow[]): Promise<InboxMessage[]> {
  if (rows.length === 0) return []
  const [shown, found] = await Promise.all([toMessages(db, rows), people([...new Set(rows.map((row) => row.person))])])
  const byId = new Map(found.map((person) => [personOf(person), person]))
  return shown.map((message, index) => {
    const { person, path, context } = rows[index]!
    const known = byId.get(person)
    const author: VoicePerson = {
      id: person,
      name: known?.name ?? null,
      ...(known?.email && { email: known.email }),
      ...(known?.note && { note: known.note }),
    }
    return { ...message, author, path, context }
  })
}

export async function inboxMessage(
  db: VoiceDatabase,
  people: VoiceOptions['people'],
  id: number,
): Promise<InboxMessage> {
  const [message] = await toInbox(db, people, await db.select().from(messages).where(eq(messages.id, id)))
  if (message === undefined) throw notFoundAppError(NOT_FOUND)
  return message
}

/** A page of the inbox, the newest first. `counts` follow the search and not the state: they are the numbers of the tabs. */
export async function inboxPage(
  db: VoiceDatabase,
  people: VoiceOptions['people'],
  {
    state,
    search,
    before,
  }: { state?: VoiceState | undefined; search?: string | undefined; before?: number | undefined },
): Promise<InboxPage> {
  let found: SQL | undefined
  if (search) {
    const pattern = `%${search.replaceAll(/[\\%_]/gu, String.raw`\$&`)}%`
    found = or(
      sql`${messages.text} ilike ${pattern}`,
      sql`exists (select 1 from ${replies} where ${replies.messageId} = ${messages.id} and ${replies.text} ilike ${pattern})`,
      sql`exists (select 1 from ${files} where ${files.messageId} = ${messages.id}
        and (${files.name} ilike ${pattern} or ${files.transcript} ilike ${pattern}))`,
    )
  }
  const [rows, grouped] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(and(found, state && eq(messages.state, state), before === undefined ? undefined : lt(messages.id, before)))
      .orderBy(desc(messages.id))
      .limit(INBOX_PAGE + 1),
    db
      .select({ state: messages.state, count: sql<number>`count(*)::int` })
      .from(messages)
      .where(found)
      .groupBy(messages.state),
  ])
  const counts: InboxPage['counts'] = { all: 0, open: 0, taken: 0, answered: 0, done: 0 }
  for (const { state: of, count } of grouped) {
    counts[of] = count
    counts.all += count
  }
  const page = rows.slice(0, INBOX_PAGE)
  return {
    data: await toInbox(db, people, page),
    next: rows.length > INBOX_PAGE ? page.at(-1)!.id : null,
    counts,
  }
}

/* How long until a line written at `at` leaves the hour, by the database's clock. */
const secondsLeft = (at: AnyColumn) =>
  sql<number>`greatest(1, ceil(extract(epoch from ${at} + interval '1 hour' - clock_timestamp())))::int`

/** Refuses a person who has written `limit` messages and replies within an hour. Call it in the transaction that writes. */
export async function assertUnderLimit(
  tx: Tx,
  person: string,
  limit: number,
  res: { headers: Headers; errHeaders?: Headers },
): Promise<void> {
  /* Requests of one person count one after another: each sees what the one before it has written. */
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`nuxt_stack_voice:${person}`}, 0))`)
  const own = await tx
    .select({ wait: secondsLeft(messages.createdAt) })
    .from(messages)
    .where(and(eq(messages.person, person), gt(messages.createdAt, HOUR_AGO)))
    .orderBy(desc(messages.createdAt))
    .limit(limit)
  const followed = await tx
    .select({ wait: secondsLeft(replies.createdAt) })
    .from(replies)
    .innerJoin(messages, eq(messages.id, replies.messageId))
    .where(and(eq(messages.person, person), eq(replies.isTeam, false), gt(replies.createdAt, HOUR_AGO)))
    .orderBy(desc(replies.createdAt))
    .limit(limit)
  /* The newest first: the longer a line has to wait to leave the hour, the newer it is. */
  const recent = [...own, ...followed].toSorted((one, other) => other.wait - one.wait).slice(0, limit)
  if (recent.length < limit) return
  const { wait } = recent.at(-1)!
  for (const headers of [res.headers, res.errHeaders]) headers?.set('retry-after', String(wait))
  throw createAppError({
    statusCode: 429,
    code: 'TOO_MANY_MESSAGES',
    message: `Не больше ${String(limit)} сообщений в час: попробуйте через ${String(Math.ceil(wait / 60))} мин.`,
  })
}

async function attach(tx: Tx, messageId: number, replyId: number | null, attached: AttachedFile[]): Promise<void> {
  if (attached.length === 0) return
  await tx.insert(files).values(
    attached.map(({ key, name, type, size, recording }, position) => ({
      messageId,
      replyId,
      position,
      key,
      name,
      type,
      size,
      seconds: recording?.seconds,
      peaks: recording?.peaks,
    })),
  )
}

/** The message this key has already written, or has written a reply to: a repeat later than operation keys live, or with its files uploaded
 *  anew, is known by it. */
export async function writtenAs(db: VoiceDatabase, person: string, key: string): Promise<number | undefined> {
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.person, person),
        or(
          eq(messages.sentAs, key),
          sql`exists (select 1 from ${replies} where ${replies.messageId} = ${messages.id} and ${replies.sentAs} = ${key})`,
        ),
      ),
    )
  return row?.id
}

export async function addMessage(
  tx: Tx,
  person: string,
  { text, page, path, context }: SendBody,
  attached: AttachedFile[],
  sentAs: string | undefined,
): Promise<number> {
  const [row] = await tx
    .insert(messages)
    .values({ person, text, page, path, context, sentAs })
    .returning({ id: messages.id })
  await attach(tx, row!.id, null, attached)
  return row!.id
}

/** The message's row, locked until the transaction ends: what changes its state takes it first. */
export async function lockMessage(tx: Tx, id: number, person?: string) {
  const [row] = await tx
    .select({ page: messages.page, path: messages.path, state: messages.state })
    .from(messages)
    .where(and(eq(messages.id, id), person === undefined ? undefined : eq(messages.person, person)))
    .for('update')
  if (row === undefined) throw notFoundAppError(NOT_FOUND)
  return row
}

/** A follow-up of the author: the message is `open` again. */
export async function addPersonReply(
  tx: Tx,
  {
    id,
    person,
    text,
    quoted,
    screen,
    attached,
    limit,
    sentAs,
  }: {
    id: number
    person: string
    text: string
    quoted: number | undefined
    /** Where the person was; a tab of an earlier build does not say. */
    screen: { page: string; path: string } | undefined
    attached: AttachedFile[]
    limit: number
    sentAs: string | undefined
  },
  res: { headers: Headers; errHeaders?: Headers },
): Promise<{ path: string }> {
  const message = await lockMessage(tx, id, person)
  await assertUnderLimit(tx, person, limit, res)
  if (quoted) {
    const known = await tx
      .select({ id: replies.id })
      .from(replies)
      .where(and(eq(replies.id, quoted), eq(replies.messageId, id)))
    if (known.length === 0) throw notFoundAppError('Сообщение, на которое вы отвечаете, не найдено')
  }
  const moved = screen?.page === message.page ? undefined : screen
  const [reply] = await tx
    .insert(replies)
    .values({ messageId: id, author: person, isTeam: false, text, quoted, sentAs, ...moved })
    .returning({ id: replies.id })
  await attach(tx, id, reply!.id, attached)
  await tx
    .update(messages)
    .set({ state: 'open', doneAt: null, doneVersion: null, printedAt: sql`now()` })
    .where(eq(messages.id, id))
  return { path: moved?.path ?? message.path }
}

/** An answer of the team. */
export async function addAnswer(
  tx: Tx,
  id: number,
  author: string,
  text: string,
): Promise<{ path: string; state: VoiceState; person: string }> {
  const { path, state } = await lockMessage(tx, id)
  const next = state === 'done' ? 'done' : 'answered'
  await tx.insert(replies).values({ messageId: id, author, isTeam: true, text })
  const [row] = await tx
    .update(messages)
    .set({ state: next, printedAt: sql`now()` })
    .where(eq(messages.id, id))
    .returning({ person: messages.person })
  return { path, state: next, person: row!.person }
}

/** «Взять в работу»; a message already taken or done stays as it is. */
export async function takeMessage(
  db: VoiceDatabase,
  id: number,
): Promise<{ path: string; person: string } | undefined> {
  const [row] = await db
    .update(messages)
    .set({ state: 'taken', takenAt: sql`now()`, printedAt: sql`now()` })
    .where(and(eq(messages.id, id), inArray(messages.state, ['open', 'answered'])))
    .returning({ path: messages.path, person: messages.person })
  return row
}

/** Claims «the entry has fulfilled the message»: true for exactly one caller, ever. */
export async function claimEntry(tx: Tx, messageId: number, version: string): Promise<boolean> {
  const claimed = await tx
    .insert(fulfilled)
    .values({ messageId, version })
    .onConflictDoNothing()
    .returning({ messageId: fulfilled.messageId })
  return claimed.length > 0
}

/** The team's reply that carries the entry. */
export async function addNewsReply(tx: Tx, messageId: number, version: string, author: string | null): Promise<void> {
  await tx.insert(replies).values({ messageId, author, isTeam: true, text: '', newsVersion: version })
}

/** The change of a message an entry has fulfilled; `state` stays where the person has written since. */
export async function setFulfilled(tx: Tx, id: number, version: string, state: 'done' | 'open'): Promise<string> {
  const [row] = await tx
    .update(messages)
    .set({ printedAt: sql`now()`, ...(state === 'done' && { state, doneAt: sql`now()`, doneVersion: version }) })
    .where(eq(messages.id, id))
    .returning({ person: messages.person })
  return row!.person
}

/** «Сделано в обновлении…», by hand: done whatever the person has written; the reply comes once per entry. `undefined`: nothing changed. */
export async function markDone(
  tx: Tx,
  id: number,
  author: string,
  version: string,
): Promise<{ path: string; person: string } | undefined> {
  const { path, state } = await lockMessage(tx, id)
  const isNew = await claimEntry(tx, id, version)
  if (!isNew && state === 'done') return undefined
  if (isNew) await addNewsReply(tx, id, version, author)
  return { path, person: await setFulfilled(tx, id, version, 'done') }
}

/** Marks read what the author had on the screen, and nothing of another person's. True when something was unread. */
export async function markRead(db: VoiceDatabase, person: string, ids: number[]): Promise<boolean> {
  if (ids.length === 0) return false
  const marked = await db
    .update(replies)
    .set({ readAt: sql`now()` })
    .where(
      and(
        inArray(replies.id, ids),
        eq(replies.isTeam, true),
        isNull(replies.readAt),
        sql`${replies.messageId} in (select ${messages.id} from ${messages} where ${messages.person} = ${person})`,
      ),
    )
    .returning({ id: replies.id })
  return marked.length > 0
}

/** How many recordings of each message nobody has read yet, replies included: the `voice` of its log line. */
async function waitingOf(db: VoiceDatabase, ids: number[]): Promise<Map<number, number>> {
  const rows = await db
    .select({ id: files.messageId, count: sql<number>`count(*)::int` })
    .from(files)
    .where(
      and(inArray(files.messageId, ids), isNotNull(files.seconds), isNull(files.transcript), eq(files.failed, false)),
    )
    .groupBy(files.messageId)
  return new Map(rows.map(({ id, count }) => [id, count]))
}

/** How many replies of the author each message has. */
async function repliesOf(db: VoiceDatabase, ids: number[]): Promise<Map<number, number>> {
  const rows = await db
    .select({ id: replies.messageId, count: sql<number>`count(*)::int` })
    .from(replies)
    .where(and(inArray(replies.messageId, ids), eq(replies.isTeam, false)))
    .groupBy(replies.messageId)
  return new Map(rows.map(({ id, count }) => [id, count]))
}

/** Prints the line of each change, after its commit. */
export async function announce(db: VoiceDatabase, changes: readonly Omit<Change, 'voice' | 'said'>[]): Promise<void> {
  if (changes.length === 0) return
  const ids = changes.map(({ id }) => id)
  const [waiting, added] = await Promise.all([waitingOf(db, ids), repliesOf(db, ids)])
  for (const change of changes) {
    printLine({ ...change, voice: waiting.get(change.id) ?? 0, said: 1 + (added.get(change.id) ?? 0) })
  }
}
