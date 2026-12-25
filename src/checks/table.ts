/* Своя схема, как у ключей операций: drizzle-kit проекта её не видит, а ставит шаг мигратора `./migrate.ts`. */

import { jsonb, pgSchema, text } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_checks'
export const TABLE_NAME = 'answers'

/** О чём по вопросу уже сказано. */
export interface Told {
  ids: string[]
  unneeded: string[]
  failure?: string | undefined
}

export const answers = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  name: text('name').primaryKey(),
  told: jsonb('told').$type<Told>().notNull(),
})
