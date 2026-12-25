/* Its own schema, as with the operation keys: the project's drizzle-kit does not see it, the `./migrate.ts` migrator step installs it. */

import { integer, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_auth'
export const TABLE_NAME = 'code_quotas'

export const codeQuotas = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  /** Window and address hash: the addresses themselves are not here. */
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
