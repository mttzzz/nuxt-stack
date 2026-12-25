/* A schema of its own, like that of operation keys: the project's drizzle-kit does not see it, the migrator step `./migrate.ts` installs it. */

import { bigint, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_uploads'
export const TABLE_NAME = 'tickets'

/** Tickets. A row means the file belongs to nobody: not written yet, or its record is gone. Once expired, the clean-up erases it. */
export const tickets = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  key: text('key').primaryKey(),
  purpose: text('purpose').notNull(),
  target: text('target').notNull(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
