/* A separate schema, as with pg-boss: the project's drizzle-kit does not see or touch it; it is installed by
   the migrator step `./migrate.ts`. */

import { bigint, integer, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

import type { Said } from '../words/index.ts'

export const SCHEMA_NAME = 'nuxt_stack_operations'
export const TABLE_NAME = 'operations'

/** What a repeat will get instead of the response: nothing more about the refusal is stored. */
export interface Refusal {
  status: number
  message: string
  code?: string
  /** The word of the package in it: a repeat may come from a tab in another language. */
  said?: Said
}

export const operations = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  userId: text('user_id').notNull(),
  route: text('route').notNull(),
  key: text('key').notNull(),
  bodyLength: bigint('body_length', { mode: 'number' }),
  boundaryLength: integer('boundary_length').notNull(),
  bodyHash: text('body_hash'),
  state: text('state', { enum: ['running', 'done', 'failed'] }).notNull(),
  /** `{ ref }`, only for an endpoint with `reply`. */
  result: jsonb('result').$type<{ ref?: unknown }>(),
  failure: jsonb('failure').$type<Refusal>(),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
