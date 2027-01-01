/* WHAT PEOPLE DO WITH THE BOT, and where Telegram is told to send it. Telegram repeats an update until it is answered: what an update
   does is written down with its id in one transaction, so it is done once, in whichever pod. */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { and, eq, gt, sql } from 'drizzle-orm'

import { callBotApi } from '../index.ts'
import { quiet, type TelegramDatabase, type TelegramLinkOptions, type TransactionOf } from './options.ts'
import { patiently } from './patience.ts'
import { invites, links, updates } from './schema.ts'
import { BUDGET_MS, isRefused, kindOf, logger, type Sender } from './send.ts'
import { hashOf, type Store } from './store.ts'
import { TELEGRAM_ROUTE } from './types.ts'
import { type Incoming, readUpdate, TOKEN_PREFIX } from './updates.ts'
import { DEFAULT_WORDS, type TelegramWords } from './words.ts'

/* A start waits for nobody: these are the waits between the tries of one. */
const PAUSES_MS = [1_000, 10_000, 60_000]

/** What Telegram sends in `x-telegram-bot-api-secret-token`: made of the token, so there is nothing more to keep, and both pods of a
 *  rollout make the same one. The words are a contract: another program that owns the bot's webhook makes the same secret to hand updates over. */
export const webhookSecret = (token: string): string =>
  createHmac('sha256', token).update('nuxt-stack telegram webhook').digest('hex')

const digest = (text: string): Uint8Array => createHash('sha256').update(text).digest()

export interface Webhook {
  /** In constant time. */
  isFromTelegram: (given: string | null, token: string) => boolean
  /** An update of the bot: `true` if it was the link's — a `/start` of one of its links, a `/stop` or a stop of the bot in a connected
   *  chat — and is done with. Throws when the database fails: answer 5xx, and Telegram brings it again. */
  handle: (update: unknown) => Promise<boolean>
  /** What only the webhook of the package answers: a project's own bot has its own words for the rest. */
  answer: (update: unknown) => Promise<void>
  register: () => Promise<void>
  /** After a person has disconnected the chat in the profile. */
  farewell: (chat: string, person: string) => Promise<void>
  words: TelegramWords
}

/* What a press of «Старт» came to. */
type Pressed = { person: string } | { isTaken: true } | { persons: string[] }

/* `false`: the update has been acted on already. Telegram gives up on one within a day. */
async function claim(on: TelegramDatabase, id: number): Promise<boolean> {
  await on.delete(updates).where(sql`${updates.receivedAt} < now() - interval '2 days'`)
  const taken = await on.insert(updates).values({ id }).onConflictDoNothing().returning({ id: updates.id })
  return taken.length > 0
}

/* The logins of a chat, in the order they were connected. */
async function personsOf(on: TelegramDatabase, chat: string): Promise<string[]> {
  const rows = await on.select({ person: links.person }).from(links).where(eq(links.chat, chat)).orderBy(links.linkedAt)
  return rows.map(({ person }) => person)
}

export function createWebhook<Db extends TelegramDatabase>(
  { db, bot, save, words: own }: TelegramLinkOptions<Db>,
  { signal, report, writer, post }: Sender,
  { connect }: Store<Db>,
): Webhook {
  type Tx = TransactionOf<Db>
  const words: TelegramWords = { ...DEFAULT_WORDS, ...own }

  async function reply(chat: string, said: () => string | Promise<string>): Promise<void> {
    try {
      const token = writer()
      if (token) await post(token, chat, await said())
    } catch (error) {
      logger.warn('ответ бота не отправлен', { error: kindOf(error) })
    }
  }

  /* `act` once for an update; `undefined`: it was acted on before. One that finds nothing of the link's leaves no mark. */
  function once<Found>(id: number, act: (tx: Tx) => Promise<Found[]>): Promise<Found[] | undefined> {
    return patiently(db, async (tx) => {
      if (!(await claim(tx, id))) return undefined
      const found = await act(tx)
      if (found.length === 0) await tx.delete(updates).where(eq(updates.id, id))
      return found
    })
  }

  async function accept({ id, chat, username, firstName }: Incoming, token: string): Promise<void> {
    const found = await once<Pressed>(id, async (tx) => {
      const [invite] = await tx
        .delete(invites)
        .where(and(eq(invites.token, hashOf(token)), gt(invites.expiresAt, sql`now()`)))
        .returning({ person: invites.person })
      const outcome = invite && (await connect(tx, invite.person, chat, { username, firstName }))
      if (outcome === 'connected') return [{ person: invite!.person }]
      /* The link is used up either way: it would be refused again. */
      return [outcome === 'taken' ? { isTaken: true } : { persons: await personsOf(tx, chat) }]
    })
    const [done] = found ?? []
    if (!done) return
    if ('person' in done) {
      await signal([done.person])
      await reply(chat, () => words.hello(done.person))
    } else {
      await reply(chat, 'isTaken' in done ? words.taken : () => words.expired(done.persons))
    }
  }

  async function stop({ id, chat }: Incoming): Promise<boolean> {
    const persons = await once(id, async (tx) => {
      const gone = await tx.delete(links).where(eq(links.chat, chat)).returning({ person: links.person })
      await Promise.all(gone.map(({ person }) => save?.(tx, person, null)))
      return gone.map(({ person }) => person)
    })
    if (persons === undefined) return true
    if (persons.length === 0) return false
    await signal(persons)
    await reply(chat, () => words.goodbye(persons))
    return true
  }

  async function mark({ id, chat }: Incoming, isStopped: boolean): Promise<boolean> {
    const persons = await once(id, async (tx) => {
      const marked = await tx
        .update(links)
        .set({ blockedAt: isStopped ? sql`coalesce(${links.blockedAt}, now())` : null })
        .where(eq(links.chat, chat))
        .returning({ person: links.person })
      return marked.map(({ person }) => person)
    })
    if (persons === undefined) return true
    await signal(persons)
    return persons.length > 0
  }

  const handle: Webhook['handle'] = (raw) =>
    quiet(async () => {
      const update = readUpdate(raw)
      if (!update) return false
      if (update.what === 'start' && update.payload?.startsWith(TOKEN_PREFIX)) {
        await accept(update, update.payload)
        return true
      }
      if (update.what === 'stop') return stop(update)
      if (update.what === 'kicked' || update.what === 'member') return mark(update, update.what === 'kicked')
      return false
    })

  const answer: Webhook['answer'] = (raw) =>
    quiet(async () => {
      const update = readUpdate(raw)
      if (!update || update.what === 'kicked' || update.what === 'member') return
      const { id, chat } = update
      /* The mark and what the answer needs, in one transaction: a failure leaves no mark, and the repeat is answered. */
      const persons = await db.transaction(async (tx) => ((await claim(tx, id)) ? personsOf(tx, chat) : undefined))
      if (!persons) return
      /* A `/stop` that comes here has found nothing to disconnect. */
      if (update.what !== 'start') return reply(chat, update.what === 'stop' ? words.nothing : words.other)
      /* A payload that is not the package's is a link of the portal's former bot. */
      if (update.payload !== undefined) return reply(chat, () => words.expired(persons))
      return reply(chat, persons.length > 0 ? () => words.connected(persons) : words.start)
    })

  /* A chat that still serves other logins is not told that nothing comes any more. */
  const farewell: Webhook['farewell'] = (chat, person) =>
    reply(chat, async () => {
      const others = await personsOf(db, chat)
      return others.length > 0 ? words.stillHere([person], others) : words.goodbye([person])
    })

  async function register(attempt = 0): Promise<void> {
    try {
      const { site } = bot()
      const token = site && writer()
      if (!token) return
      await callBotApi(
        token,
        'setWebhook',
        {
          url: `${site.replace(/\/+$/u, '')}${TELEGRAM_ROUTE}/webhook`,
          secret_token: webhookSecret(token),
          allowed_updates: ['message', 'my_chat_member'],
        },
        { budgetMs: BUDGET_MS },
      )
    } catch (error) {
      if (isRefused(error)) return report(error, 'вебхук бота не установлен')
      const pause = PAUSES_MS[attempt]
      if (pause === undefined) return logger.error('вебхук бота не установлен: бот не слышит людей', error)
      report(error, 'вебхук бота не установлен, повторим')
      await Bun.sleep(pause)
      return register(attempt + 1)
    }
  }

  return {
    isFromTelegram: (given, token) => given !== null && timingSafeEqual(digest(given), digest(webhookSecret(token))),
    handle,
    answer,
    register: () => register(),
    farewell,
    words,
  }
}
