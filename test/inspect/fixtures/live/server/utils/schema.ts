import { date, integer, numeric, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const people = pgTable('people', { id: text().primaryKey(), name: text().notNull() })
export const partners = pgTable('partners', {
  id: integer().primaryKey(),
  name: text().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
})
export const claims = pgTable('claims', {
  id: integer().primaryKey(),
  title: text().notNull(),
  partnerId: integer('partner_id').notNull(),
  managerId: text('manager_id').notNull(),
})
export const comments = pgTable('comments', {
  id: integer().primaryKey(),
  claimId: integer('claim_id').notNull(),
  body: text().notNull(),
})
export const payments = pgTable('payments', {
  id: integer().primaryKey(),
  claimId: integer('claim_id').notNull(),
  amount: numeric().notNull(),
})
export const tasks = pgTable('tasks', {
  id: integer().primaryKey(),
  person: text().notNull(),
  title: text().notNull(),
})
export const teams = pgTable('teams', { person: text().notNull(), team: text().notNull() })
export const members = pgTable('members', { person: text().primaryKey(), slug: text().notNull() })
export const seats = pgTable('seats', { person: text().primaryKey(), slug: text().notNull() })
export const drafts = pgTable('drafts', { id: integer().primaryKey(), title: text().notNull() })
export const visits = pgTable('visits', {
  id: integer().primaryKey(),
  office: text().notNull(),
  title: text().notNull(),
})
export const remarks = pgTable('remarks', {
  id: integer().primaryKey(),
  visitId: integer('visit_id')
    .notNull()
    .references(() => visits.id),
  body: text().notNull(),
})
export const shifts = pgTable('shifts', {
  id: integer().primaryKey(),
  title: text().notNull(),
  day: date().notNull(),
})
export const looks = pgTable('looks', { id: integer().primaryKey(), times: integer().notNull() })
export const auditLog = pgTable('audit', { id: integer().primaryKey(), line: text().notNull() })
