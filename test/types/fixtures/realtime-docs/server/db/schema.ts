/* The portal the examples of the pages of live data are written for. Its config is one of them. */
import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const claims = pgTable('claims', {
  id: text().primaryKey(),
  partnerId: text().notNull(),
  managerId: text().notNull(),
  syncedAt: timestamp(),
})
export const claimFiles = pgTable('claim_files', { id: text().primaryKey(), claimId: text().notNull() })
export const claimViews = pgTable('claim_views', { userId: text().notNull(), claimId: text().notNull() })
export const members = pgTable('members', { userId: text().notNull(), partnerId: text().notNull() })
export const notices = pgTable('notices', {
  id: text().primaryKey(),
  userId: text().notNull(),
  title: text().notNull(),
})
export const auditLog = pgTable('audit_log', { id: text().primaryKey() })
export const sessions = pgTable('session', {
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
