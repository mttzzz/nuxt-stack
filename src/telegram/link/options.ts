/* What a project tells `defineTelegramLink`. */

import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { AnyRelations } from 'drizzle-orm/relations'

import { quietFor } from '../../postgres/quiet.ts'
import type { TelegramWords } from './words.ts'

/** A drizzle database over postgres.js or Bun.SQL. */
export type TelegramDatabase = Pick<
  PgAsyncDatabase<PgQueryResultHKT, AnyRelations>,
  'delete' | 'execute' | 'insert' | 'select' | 'transaction' | 'update'
>

export type TransactionOf<Db extends TelegramDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

export interface TelegramBot {
  /** From BotFather. Empty: there is no bot here, nothing is offered and nothing is sent. */
  token: string | undefined
  /** The bot's username, without `@`. */
  name: string | undefined
  /** The address people open the portal at, `https://example.com`: a deployed server tells Telegram to send the updates there. Absent:
   *  it tells nothing, the project has a webhook of its own and hands updates over by `handle`. */
  site?: string | undefined
}

export interface TelegramLinkOptions<Db extends TelegramDatabase = TelegramDatabase> {
  db: Db
  /** Read at every use. */
  bot: () => TelegramBot
  /** The project's own column, in the same transaction: `null` disconnects. An answer that says no row was written (`count: 0`, an empty
   *  `returning()`) means the person is gone, and nothing is connected. */
  save?: (tx: TransactionOf<Db>, person: string, chat: string | null) => unknown
  words?: Partial<TelegramWords>
  /** The project's live signal: the row of this person in the profile has changed. */
  changed?: (person: string) => unknown
}

/** Runs the work; a failure of the database comes out without the values of its query. */
export const quiet = quietFor('telegram')
