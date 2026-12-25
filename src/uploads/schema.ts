/* Своя схема, как у ключей операций: drizzle-kit проекта её не видит, а ставит шаг мигратора `./migrate.ts`. */

import { bigint, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_uploads'
export const TABLE_NAME = 'tickets'

/** Билеты. Есть строка — файл ничей: его ещё не записали или запись уже удалили. Срок вышел — его сотрёт уборка. */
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
