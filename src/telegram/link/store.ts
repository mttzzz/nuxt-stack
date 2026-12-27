/* THE LINKS. Whoever changes a person's link deletes or writes their invite first: whoever is accepting it holds that row, so the two go
   one after another. */

import { createHash, randomBytes } from 'node:crypto'

import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'

import {
  badRequestAppError,
  conflictAppError,
  conflictFromUnique,
  createAppError,
  notFoundAppError,
} from '../../errors/server.ts'
import { wroteNothing } from '../../postgres/written.ts'
import { quiet, type TelegramDatabase, type TelegramLinkOptions, type TransactionOf } from './options.ts'
import { patiently } from './patience.ts'
import { invites, links, marks } from './schema.ts'
import type { Sender } from './send.ts'
import type { TelegramInvite, TelegramState } from './types.ts'
import { TOKEN_PREFIX } from './updates.ts'

const INVITE_LIFE = sql`now() + interval '15 minutes'`
const TRIAL_PAUSE_S = 30
const CHAT = /^-?[1-9]\d{0,18}$/u

export const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

const nobody = () => notFoundAppError('Подключать некому: запись удалена')

export interface Store<Db extends TelegramDatabase> {
  /** Where the person's messages go. */
  read: (person: string) => Promise<TelegramState>
  /** Connects a chat by its number, as typed by an administrator: not proven until a message reaches it. */
  link: (person: string, chat: string | number, tx?: TransactionOf<Db>) => Promise<void>
  /** Disconnects; answers the chat it was. */
  unlink: (person: string, tx?: TransactionOf<Db>) => Promise<string | undefined>
  /** Two logins are one person: of their two chats a working one beats a stopped one, then the one a message has reached, then the later,
   *  and of two connected at one moment `to`'s. */
  move: (from: string, to: string, tx?: TransactionOf<Db>) => Promise<void>
  /** The person is deleted: `save` is not called. */
  forget: (person: string, tx?: TransactionOf<Db>) => Promise<void>
  invite: (person: string, bot: string) => Promise<TelegramInvite>
  /** The link and the project's column, together or not at all. `gone`: the project has no such person any more; `taken`: its column
   *  keeps a chat on one row only and another has this one. `seen` is what Telegram has just said of the chat, after «Старт». */
  connect: (
    tx: TransactionOf<Db>,
    person: string,
    chat: string,
    seen?: { username: string | null; firstName: string | null },
  ) => Promise<'connected' | 'gone' | 'taken'>
  /** The chat for a trial message, no more often than once in a while. */
  takeTrial: (person: string) => Promise<string>
  /** A pod with this code serves: the pods that kept only the project's column are on their way out (`telegramSchema({ from })`). */
  served: () => Promise<void>
}

/* What is known of the chat stays while it is the same chat. */
const same = (column: PgColumn) => sql`case when ${links.chat} = excluded.chat then ${column} end`

async function disconnect(tx: TelegramDatabase, person: string): Promise<string | undefined> {
  await tx.delete(invites).where(eq(invites.person, person))
  const [gone] = await tx.delete(links).where(eq(links.person, person)).returning({ chat: links.chat })
  return gone?.chat
}

export function createStore<Db extends TelegramDatabase>(
  { db, save }: TelegramLinkOptions<Db>,
  { signal }: Sender,
): Store<Db> {
  /* In the caller's transaction, or in a patient one of its own. */
  const within = <Result>(tx: TransactionOf<Db> | undefined, work: (own: TransactionOf<Db>) => Promise<Result>) =>
    tx ? tx.transaction(work) : patiently(db, work)

  const connect: Store<Db>['connect'] = async (tx, person, chat, seen) => {
    const gone = new Error('gone')
    try {
      await tx.transaction(async (own) => {
        await own
          .insert(links)
          .values({ person, chat, ...seen })
          .onConflictDoUpdate({
            target: links.person,
            set: {
              chat: sql`excluded.chat`,
              linkedAt: sql`clock_timestamp()`,
              ...(seen ?? { username: same(links.username), firstName: same(links.firstName) }),
              deliveredAt: same(links.deliveredAt),
              /* The number typed again says nothing about a stopped bot; «Старт» does. */
              blockedAt: seen ? null : same(links.blockedAt),
            },
          })
        /* «Старт» says for every login of the chat who they are writing to, and that the bot is not stopped. */
        if (seen) {
          await own
            .update(links)
            .set({ ...seen, blockedAt: null })
            .where(eq(links.chat, chat))
        }
        if (wroteNothing(await save?.(own, person, chat))) throw gone
      })
      return 'connected'
    } catch (error) {
      if (error === gone) return 'gone'
      if (conflictFromUnique(error) !== undefined) return 'taken'
      throw error
    }
  }

  return {
    connect,

    read: (person) =>
      quiet(async () => {
        const [row] = await db.select().from(links).where(eq(links.person, person))
        if (!row) return { state: 'off' }
        return {
          state: row.blockedAt ? 'blocked' : 'on',
          account: row.username ? `@${row.username}` : (row.firstName ?? undefined),
          deliveredAt: row.deliveredAt?.toISOString(),
        }
      }),

    link: (person, chat, tx) =>
      quiet(async () => {
        const number = String(chat).trim()
        if (!CHAT.test(number)) throw badRequestAppError('Это не номер чата Telegram')
        await within(tx, async (own) => {
          await own.delete(invites).where(eq(invites.person, person))
          const outcome = await connect(own, person, number)
          if (outcome === 'gone') throw nobody()
          if (outcome === 'taken') throw conflictAppError('Этот чат уже подключён к другой записи')
        })
        if (!tx) await signal([person])
      }),

    unlink: (person, tx) =>
      quiet(async () => {
        const chat = await within(tx, async (own) => {
          const gone = await disconnect(own, person)
          if (gone !== undefined) await save?.(own, person, null)
          return gone
        })
        if (chat !== undefined && !tx) await signal([person])
        return chat
      }),

    forget: (person, tx) =>
      quiet(async () => {
        const chat = await within(tx, (own) => disconnect(own, person))
        if (chat !== undefined && !tx) await signal([person])
      }),

    move: (from, to, tx) =>
      quiet(async () => {
        /* Moved onto itself, the row would be deleted as the other's. */
        if (from === to) return
        const moved = await within(tx, async (own) => {
          /* Both: a «Старт» of either login holds its invite, and what it connects is then seen. */
          await own.delete(invites).where(inArray(invites.person, [from, to]))
          const rows = await own
            .select({ person: links.person, chat: links.chat })
            .from(links)
            .where(inArray(links.person, [from, to]))
            /* The last is the best. */
            .orderBy(
              sql`${links.blockedAt} is null`,
              sql`${links.deliveredAt} is not null`,
              links.linkedAt,
              sql`${links.person} = ${to}`,
            )
            .for('update')
          const theirs = rows.find(({ person }) => person === from)
          if (!theirs) return false
          /* The column of the login left behind is cleared first, for a project that keeps a chat on one row only. That login may be
             deleted already: what `save` answers about it is not asked. */
          await save?.(own, from, null)
          if (rows.at(-1) !== theirs) {
            await own.delete(links).where(eq(links.person, from))
            return true
          }
          await own.delete(links).where(eq(links.person, to))
          await own.update(links).set({ person: to }).where(eq(links.person, from))
          if (wroteNothing(await save?.(own, to, theirs.chat))) throw nobody()
          return true
        })
        if (moved && !tx) await signal([from, to])
      }),

    invite: (person, bot) =>
      quiet(async () => {
        /* 27 characters of the 64 Telegram allows. */
        const token = TOKEN_PREFIX + randomBytes(16).toString('base64url')
        const made = { token: hashOf(token), expiresAt: INVITE_LIFE }
        const [saved] = await db
          .insert(invites)
          .values({ person, ...made })
          .onConflictDoUpdate({ target: invites.person, set: made })
          .returning({ expiresAt: invites.expiresAt })
        return { url: `https://t.me/${bot}?start=${token}`, expiresAt: saved!.expiresAt.toISOString() }
      }),

    served: () =>
      quiet(async () => {
        await db.insert(marks).values({ what: 'served' }).onConflictDoNothing()
      }),

    takeTrial: async (person) => {
      const pause = sql.raw(`interval '${String(TRIAL_PAUSE_S)} seconds'`)
      const [taken] = await db
        .update(links)
        .set({ triedAt: sql`now()` })
        .where(and(eq(links.person, person), or(isNull(links.triedAt), lt(links.triedAt, sql`now() - ${pause}`))))
        .returning({ chat: links.chat })
      if (taken) return taken.chat
      const [row] = await db
        .select({ left: sql<number>`ceil(extract(epoch from ${links.triedAt} + ${pause} - now()))::int` })
        .from(links)
        .where(eq(links.person, person))
      if (!row) throw conflictAppError('Telegram не подключён')
      throw createAppError({
        statusCode: 429,
        code: 'TOO_SOON',
        message: `Только что проверяли. Повторите через ${String(row.left)} с.`,
      })
    },
  }
}
