/* THE TICK, once a minute in every pod. Pods of several kinds run the same image, so whatever must happen once per portal is claimed in the
   database: a row lock that others skip, an `update … returning`, a row only one insert gets in. */

import { setTimeout as sleep } from 'node:timers/promises'

import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm'

import { codeOf } from '../postgres/quiet.ts'
import {
  build,
  entryOf,
  kindOf,
  logger,
  quiet,
  signal,
  type VoiceDatabase,
  type VoiceNotice,
  type VoiceOptions,
} from './core.ts'
import { addNewsReply, announce, claimEntry, setFulfilled } from './messages.ts'
import { fulfilled, messages, replies } from './schema.ts'

const EVERY_MS = 60_000
/* The server is up by then, and a restart does not put off what is due. */
const FIRST_MS = 1_000
const TELL_TRIES = 5

interface Untold {
  id: number
  messageId: number
  person: string
  text: string
  newsVersion: string | null
}

function noticeOf({ messageId, person, text, newsVersion }: Untold): VoiceNotice {
  const path = `/?voice=${String(messageId)}`
  if (newsVersion === null) return { person, title: 'Ответ на ваше сообщение', text, path }
  const { title, line } = entryOf(newsVersion)!
  return { person, title: `Сделано: ${title}`, text: line, path }
}

/* The text of a failure may quote the address it was sent to: only its kind goes out. */
async function countTry(db: VoiceDatabase, { id, messageId }: Untold, error: unknown): Promise<void> {
  const [row] = await db
    .update(replies)
    .set({ tellTries: sql`${replies.tellTries} + 1` })
    .where(eq(replies.id, id))
    .returning({ tries: replies.tellTries })
  const facts = { message: messageId, reply: id, error: kindOf(error), code: codeOf(error) }
  if (row && row.tries >= TELL_TRIES) logger.error('ответ не доставлен после пяти попыток', facts)
  else logger.info('ответ не доставлен, будет ещё попытка', facts)
}

/** An answer unread for two minutes goes to `tell`, in one transaction with the mark of it: a pod killed between the two loses nothing. */
async function tellStep({ db, tell }: VoiceOptions): Promise<void> {
  if (!tell) return
  /* An answer of an entry this build lacks waits for a pod that has it: there would be nothing to link to. */
  const known = build.news.map((entry) => entry.version)
  let after = 0
  for (;;) {
    let claimed: Untold | undefined
    try {
      // oxlint-disable-next-line no-await-in-loop -- one answer a transaction
      await db.transaction(async (tx) => {
        const [reply] = await tx
          .select({
            id: replies.id,
            messageId: replies.messageId,
            person: messages.person,
            text: replies.text,
            newsVersion: replies.newsVersion,
          })
          .from(replies)
          .innerJoin(messages, eq(messages.id, replies.messageId))
          .where(
            and(
              gt(replies.id, after),
              eq(replies.isTeam, true),
              isNull(replies.readAt),
              isNull(replies.toldAt),
              lt(replies.tellTries, TELL_TRIES),
              lt(replies.createdAt, sql`now() - interval '2 minutes'`),
              or(isNull(replies.newsVersion), inArray(replies.newsVersion, known)),
            ),
          )
          .orderBy(asc(replies.id))
          .limit(1)
          .for('update', { of: replies, skipLocked: true })
        if (!reply) return
        claimed = reply
        await tell(tx, noticeOf(reply))
        await tx
          .update(replies)
          .set({ toldAt: sql`now()` })
          .where(eq(replies.id, reply.id))
      })
    } catch (error) {
      if (claimed === undefined) throw error
      // oxlint-disable-next-line no-await-in-loop
      await countTry(db, claimed, error)
    }
    if (claimed === undefined) return
    /* One try a tick: the rest of the tries are for later minutes. */
    after = claimed.id
  }
}

/* A news file with `answers` fulfils its messages: once per message and entry. */
async function doneStep({ db, changed }: VoiceOptions): Promise<void> {
  /* The oldest first, so the replies stand in the order of the entries. */
  const pairs = build.news.toReversed().flatMap(({ version, answers }) => answers.map((id) => ({ id, version })))
  if (pairs.length === 0) return
  const claimed = await db
    .select()
    .from(fulfilled)
    .where(
      inArray(
        fulfilled.version,
        pairs.map(({ version }) => version),
      ),
    )
  const past = new Set(claimed.map(({ messageId, version }) => `${String(messageId)} ${version}`))
  for (const { id, version } of pairs) {
    if (past.has(`${String(id)} ${version}`)) continue
    // oxlint-disable-next-line no-await-in-loop -- one message a transaction
    const change = await db.transaction(async (tx) => {
      /* The message first, the claim then: a hand's «сделано» takes them in the same order, so the two never deadlock. */
      const [message] = await tx
        .select({ path: messages.path, state: messages.state, person: messages.person })
        .from(messages)
        .where(eq(messages.id, id))
        .for('update')
      if (!(await claimEntry(tx, id, version))) return undefined
      if (!message) return 'unknown'
      const [last] = await tx
        .select({ isTeam: replies.isTeam })
        .from(replies)
        .where(eq(replies.messageId, id))
        .orderBy(desc(replies.id))
        .limit(1)
      /* Written into since: the last word is the author's and nobody has answered it. */
      const state = message.state === 'open' && last?.isTeam === false ? 'open' : 'done'
      await addNewsReply(tx, id, version, null)
      await setFulfilled(tx, id, version, state)
      return { path: message.path, person: message.person, state } as const
    })
    if (change === 'unknown') logger.warn('новости: в answers номер, которого нет', { message: id, version })
    else if (change) {
      // oxlint-disable-next-line no-await-in-loop
      await announce(db, [{ id, path: change.path, what: 'reply', state: change.state }])
      // oxlint-disable-next-line no-await-in-loop
      await signal(changed, [change.person, 'team'])
    }
  }
}

/* An open message is printed again every hour: a line lost with its pod would be a person nobody hears. */
async function remindStep({ db }: VoiceOptions): Promise<void> {
  const due = await db
    .update(messages)
    .set({ printedAt: sql`now()` })
    .where(and(eq(messages.state, 'open'), lt(messages.printedAt, sql`now() - interval '1 hour'`)))
    .returning({ id: messages.id, path: messages.path })
  if (due.length === 0) return
  const written = await db
    .select({ id: replies.messageId })
    .from(replies)
    .where(
      and(
        inArray(
          replies.messageId,
          due.map(({ id }) => id),
        ),
        eq(replies.isTeam, false),
      ),
    )
  const followed = new Set(written.map(({ id }) => id))
  await announce(
    db,
    due.map(({ id, path }) => ({ id, path, what: followed.has(id) ? 'reply' : 'message', state: 'open' })),
  )
}

/* What the command in the pod wrote: its own output is not the pod's log, and it has no live signal. */
async function signalStep({ db, changed }: VoiceOptions): Promise<void> {
  const row = { id: messages.id, path: messages.path, state: messages.state, person: messages.person }
  const acted = await db.update(messages).set({ signal: false }).where(eq(messages.signal, true)).returning(row)
  const heard = await db
    .update(messages)
    .set({ transcriptSignal: false })
    .where(eq(messages.transcriptSignal, true))
    .returning(row)
  if (acted.length === 0 && heard.length === 0) return
  await announce(db, [
    ...acted.map(
      ({ id, path, state }) => ({ id, path, state, what: state === 'taken' ? 'message' : 'reply' }) as const,
    ),
    ...heard.map(({ id, path, state }) => ({ id, path, state, what: 'transcript' }) as const),
  ])
  await signal(changed, [...new Set([...acted, ...heard].map(({ person }) => person)), 'team'])
}

/** One pass: each step on its own, a failure of one stops no other. `collect` removes the files nobody keeps. Once `stopped` no further
 *  step begins, and a step cut short by the closing of the pool is no error: another pod takes it up within a minute. */
export async function tick<Db extends VoiceDatabase>(
  options: VoiceOptions<Db>,
  collect: (() => Promise<unknown>) | undefined,
  stopped?: AbortSignal,
): Promise<void> {
  /* `tell` gets the transaction of the project's own database: the steps only hand it on. */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- and `tell` gets back the very transaction of that database
  const loose = options as unknown as VoiceOptions
  const steps = [tellStep, doneStep, remindStep, signalStep, ...(collect ? [collect] : [])]
  for (const step of steps) {
    if (stopped?.aborted) return
    try {
      // oxlint-disable-next-line no-await-in-loop -- the steps take turns on the pool
      await quiet(() => step(loose))
    } catch (error) {
      if (stopped?.aborted) logger.info('шаг тика оборван выключением', { code: codeOf(error) })
      else logger.error('шаг тика не выполнен', error)
    }
  }
}

/** Runs `run` shortly after the start and then a minute after each pass has ended. Returns the way to stop: no new pass begins, and the
 *  promise waits for the step that is running, so that the pool is not closed under it. */
export function everyMinute(run: (stopped: AbortSignal) => Promise<void>): () => Promise<void> {
  const stop = new AbortController()
  async function loop(): Promise<void> {
    for (let delay = FIRST_MS; ; delay = EVERY_MS) {
      /* The wait keeps no process alive. */
      // oxlint-disable-next-line no-await-in-loop -- the passes follow one another
      await sleep(delay, undefined, { signal: stop.signal, ref: false })
      // oxlint-disable-next-line no-await-in-loop
      await run(stop.signal)
    }
  }
  /* The one rejection is the stop itself: `run` does not throw. */
  const over = loop().catch(() => undefined)
  return () => {
    stop.abort()
    return over
  }
}
