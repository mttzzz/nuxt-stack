/* Своя схема, как у ключей операций: drizzle-kit проекта её не видит, а ставит шаг мигратора `./migrate.ts`. */

import { integer, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_auth'
export const TABLE_NAME = 'code_quotas'

export const codeQuotas = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  /** Окно и хеш адреса: самих адресов здесь нет. */
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
