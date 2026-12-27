/* A schema of its own: the project's drizzle-kit does not see it, the migrator step `./migrate.ts` installs it. */

import { bigint, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_telegram'

const schema = pgSchema(SCHEMA_NAME)
const moment = (name: string) => timestamp(name, { withTimezone: true })

/** Whose messages go where: one login has one chat, a chat may serve several logins. What the portal has seen of the chat stands in each of
 *  its rows, so it goes with the last of them. */
export const links = schema.table('links', {
  person: text('person').primaryKey(),
  chat: text('chat').notNull(),
  linkedAt: moment('linked_at').notNull().defaultNow(),
  username: text('username'),
  firstName: text('first_name'),
  /** A message has reached the chat since this login was connected to it. */
  deliveredAt: moment('delivered_at'),
  blockedAt: moment('blocked_at'),
  /** The last trial message, for the pause between two. */
  triedAt: moment('tried_at'),
})

/** A link a person has asked for and not used: one each, only the hash of its token. */
export const invites = schema.table('invites', {
  person: text('person').primaryKey(),
  token: text('token').notNull(),
  expiresAt: moment('expires_at').notNull(),
})

/** What has been done once: `copied` and `reconciled` by the migrator's move of a portal's chats, `served` by a pod. */
export const marks = schema.table('marks', {
  what: text('what').primaryKey(),
  at: moment('at').notNull().defaultNow(),
})

/** The updates of the bot acted on: Telegram may bring one twice. */
export const updates = schema.table('updates', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  receivedAt: moment('received_at').notNull().defaultNow(),
})
