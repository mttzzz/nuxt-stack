/* Своя схема, как у pg-boss: drizzle-kit проекта её не видит и не трогает, а ставит шаг мигратора `./migrate.ts`. */

import { bigint, integer, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_operations'
export const TABLE_NAME = 'operations'

/** Что повтор получит вместо ответа: больше об отказе не хранится ничего. */
export interface Refusal {
  status: number
  message: string
  code?: string
}

export const operations = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  userId: text('user_id').notNull(),
  route: text('route').notNull(),
  key: text('key').notNull(),
  bodyLength: bigint('body_length', { mode: 'number' }),
  boundaryLength: integer('boundary_length').notNull(),
  bodyHash: text('body_hash'),
  state: text('state', { enum: ['running', 'done', 'failed'] }).notNull(),
  /** `{ ref }`, только у ручки с `reply`. */
  result: jsonb('result').$type<{ ref?: unknown }>(),
  failure: jsonb('failure').$type<Refusal>(),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
