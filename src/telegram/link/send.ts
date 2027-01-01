/* MESSAGES TO PEOPLE, and what each one tells about its chat: it arrived, or the person has stopped the bot. Nothing here throws, and
   neither the token nor the words of a message get into a log. */

import { eq, inArray, sql } from 'drizzle-orm'

import { isFields } from '../../errors/fields.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { createLogThrottle } from '../../sentry/runtime/utils/log-throttle.ts'
import { forEachPooled } from '../../storage/pooled.ts'
import { clipHtml } from '../html.ts'
import { BotApiError, callBotApi } from '../index.ts'
import { mayWrite } from '../reach.ts'
import type { TelegramDatabase, TelegramLinkOptions } from './options.ts'
import { PATIENCE } from './patience.ts'
import { links } from './schema.ts'

/** `none`: there is no chat of this person, no bot here, or the server is not deployed. `blocked`: the person has stopped the bot. */
export type TelegramOutcome = 'sent' | 'blocked' | 'none' | 'failed'

export const BUDGET_MS = 10_000
/* Telegram asks to wait after a burst; a longer pause is not worth a request that hangs. */
const LONGEST_PAUSE_S = 5
const AT_ONCE = 4

export const logger = createLogger('telegram')

/** The kind of a failure for the log: the text of a failed query is the query with its values. */
export const kindOf = (error: unknown): string => (error instanceof Error ? error.name : typeof error)

const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/* A revoked or mistyped token. */
export const isRefused = (error: unknown): boolean =>
  error instanceof BotApiError && (error.status === 401 || error.status === 404)

/* The bot may not write to this chat, or there is no such chat. */
const isGone = (error: unknown): boolean =>
  error instanceof BotApiError &&
  (error.status === 403 || (error.status === 400 && /chat not found/iu.test(error.description ?? '')))

export interface Sender {
  /** Tells the project's live signal of each person. */
  signal: (persons: readonly string[]) => Promise<void>
  /** A refused token is loud once an hour: every message is lost silently otherwise. */
  report: (error: unknown, what: string) => void
  /** The token where this process may write to people. */
  writer: () => string | undefined
  /** One message to one chat. */
  post: (token: string, chat: string, html: string) => Promise<'sent' | 'blocked' | 'failed'>
  send: {
    (person: string, html: string): Promise<TelegramOutcome>
    (persons: readonly string[], html: string): Promise<Record<string, TelegramOutcome>>
  }
  /** What became of a message the project has sent to this person by itself (with buttons, a file): the row of the profile says it. */
  note: (person: string, outcome: 'sent' | 'blocked') => Promise<void>
}

export function createSender<Db extends TelegramDatabase>({ db, bot, changed }: TelegramLinkOptions<Db>): Sender {
  const refusals = createLogThrottle(60 * 60_000)

  function writer(): string | undefined {
    const { token } = bot()
    return token && mayWrite() ? token : undefined
  }

  function report(error: unknown, what: string): void {
    if (!isRefused(error)) logger.info(`${what}: ${error instanceof Error ? error.message : String(error)}`)
    else if (refusals('token') !== undefined) logger.error('Telegram не принимает токен бота', error)
  }

  async function signal(persons: readonly string[]): Promise<void> {
    await Promise.all(
      persons.map(async (person) => {
        try {
          await changed?.(person)
        } catch (error) {
          logger.warn('сигнал об изменении не отправлен', { error: kindOf(error) })
        }
      }),
    )
  }

  /* The outcome stands whether or not it is written down. `delivered`: what Telegram said of the chat; without it the chat is blocked. */
  async function noteChat(
    chat: string,
    delivered: { username?: string | null; firstName?: string | null } | undefined,
  ): Promise<void> {
    try {
      const rows = await db
        .select({ person: links.person, deliveredAt: links.deliveredAt, blockedAt: links.blockedAt })
        .from(links)
        .where(eq(links.chat, chat))
      if (rows.length === 0) return
      /* A message sent inside a transaction that has just changed the link would wait for that very transaction, for ever. */
      await db.transaction(async (tx) => {
        await tx.execute(PATIENCE)
        await tx
          .update(links)
          .set(
            delivered
              ? { ...delivered, deliveredAt: sql`now()`, blockedAt: null }
              : { blockedAt: sql`coalesce(${links.blockedAt}, now())` },
          )
          .where(eq(links.chat, chat))
      })
      /* Those whose row in the profile looks different now. */
      const news = rows.filter((row) => (delivered ? !row.deliveredAt || row.blockedAt : !row.blockedAt))
      await signal(news.map(({ person }) => person))
    } catch (error) {
      logger.warn('что стало с сообщением, не записано', { error: kindOf(error) })
    }
  }

  async function note(person: string, outcome: 'sent' | 'blocked'): Promise<void> {
    try {
      const [own] = await db.select({ chat: links.chat }).from(links).where(eq(links.person, person))
      if (own) await noteChat(own.chat, outcome === 'sent' ? {} : undefined)
    } catch (error) {
      logger.warn('что стало с сообщением, не записано', { error: kindOf(error) })
    }
  }

  async function post(token: string, chat: string, html: string): Promise<'sent' | 'blocked' | 'failed'> {
    const message = {
      chat_id: chat,
      text: clipHtml(html),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    }
    const call = () => callBotApi(token, 'sendMessage', message, { budgetMs: BUDGET_MS })
    let result: unknown
    try {
      result = await call().catch(async (error: unknown) => {
        if (!(error instanceof BotApiError) || error.status !== 429) throw error
        const seconds = error.retryAfter ?? 1
        if (seconds > LONGEST_PAUSE_S) throw error
        await Bun.sleep(seconds * 1000)
        return call()
      })
    } catch (error) {
      if (isGone(error)) {
        await noteChat(chat, undefined)
        return 'blocked'
      }
      report(error, 'сообщение не отправлено')
      return 'failed'
    }
    const seen = isFields(result) && isFields(result.chat) ? result.chat : {}
    await noteChat(chat, { username: textOf(seen.username), firstName: textOf(seen.first_name) })
    return 'sent'
  }

  function send(person: string, html: string): Promise<TelegramOutcome>
  function send(persons: readonly string[], html: string): Promise<Record<string, TelegramOutcome>>
  async function send(to: string | readonly string[], html: string) {
    const persons = typeof to === 'string' ? [to] : [...new Set(to)]
    const outcomes: Record<string, TelegramOutcome> = Object.fromEntries(persons.map((person) => [person, 'none']))
    try {
      const token = persons.length > 0 ? writer() : undefined
      if (token) {
        const rows = await db
          .select({ person: links.person, chat: links.chat })
          .from(links)
          .where(inArray(links.person, persons))
        /* A chat that serves several of them gets one message. */
        await forEachPooled([...Map.groupBy(rows, ({ chat }) => chat)], AT_ONCE, async ([chat, own]) => {
          const outcome = await post(token, chat, html)
          for (const { person } of own) outcomes[person] = outcome
        })
      }
    } catch (error) {
      logger.warn('сообщения не отправлены', { error: kindOf(error) })
      for (const person of persons) outcomes[person] = 'failed'
    }
    return typeof to === 'string' ? outcomes[to]! : outcomes
  }

  return { signal, report, writer, post, send, note }
}
