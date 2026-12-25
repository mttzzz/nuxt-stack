/* Its own schema, as with the operation keys: the project's drizzle-kit does not see it, the `./migrate.ts` migrator step installs it. */

import { jsonb, pgSchema, text } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_checks'
export const TABLE_NAME = 'answers'

/** What has already been reported for a question. */
export interface Told {
  ids: string[]
  unneeded: string[]
  failure?: string | undefined
}

export const answers = pgSchema(SCHEMA_NAME).table(TABLE_NAME, {
  name: text('name').primaryKey(),
  told: jsonb('told').$type<Told>().notNull(),
})
