/* A schema of its own: the project's drizzle-kit does not see it, the migrator step `./migrate.ts` installs it. */

import { boolean, customType, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'

export const SCHEMA_NAME = 'nuxt_stack_avatars'

const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' })
const schema = pgSchema(SCHEMA_NAME)

/** The two copies of one picture, named by their content: owners with the same picture share the row. `droppedAt` is when the last owner
 *  left it. */
export const images = schema.table('images', {
  hash: text('hash').primaryKey(),
  small: bytea('small').notNull(),
  large: bytea('large').notNull(),
  droppedAt: timestamp('dropped_at', { withTimezone: true }),
})

/** Whose picture it is. No hash: the person has taken it away, and `chosen` keeps an import from bringing one back. */
export const owners = schema.table('owners', {
  owner: text('owner').primaryKey(),
  hash: text('hash'),
  chosen: boolean('chosen').notNull(),
  /** The hash of the bytes `put` made the picture of: the same bytes again change nothing. */
  source: text('source'),
  isPublic: boolean('is_public').notNull(),
  changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
})
