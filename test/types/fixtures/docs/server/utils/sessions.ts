import { createSessions, type SessionsOptions, type SessionTable } from '@mttzzz/nuxt-stack/sessions'
import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/* The table of a project with Better Auth: what `list` answers is read from its columns. */
const table = pgTable('session', {
  id: text().primaryKey(),
  userId: text().notNull(),
  token: text().notNull(),
  userAgent: text(),
  impersonatedBy: text(),
  isRemembered: boolean(),
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull(),
  expiresAt: timestamp().notNull(),
})

declare const db: SessionsOptions<SessionTable>['db']

export const sessions = createSessions({ db, table, onEnded: () => {} })
