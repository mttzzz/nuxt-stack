import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

/* The tables are made by the test (whole.test.ts): Better Auth's with its admin plugin, and the portal's own. */

const at = (name: string) => timestamp(name, { precision: 3, withTimezone: true })
const times = { createdAt: at('createdAt').notNull(), updatedAt: at('updatedAt').notNull() }

export const schema = {
  user: pgTable('user', {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull(),
    emailVerified: boolean().notNull(),
    image: text(),
    role: text(),
    banned: boolean(),
    banReason: text(),
    banExpires: at('banExpires'),
    phone: text().notNull().default(''),
    hasReports: boolean().notNull().default(true),
    ...times,
  }),
  session: pgTable('session', {
    id: text().primaryKey(),
    token: text().notNull(),
    userId: text().notNull(),
    expiresAt: at('expiresAt').notNull(),
    ipAddress: text(),
    userAgent: text(),
    impersonatedBy: text(),
    ...times,
  }),
  account: pgTable('account', {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text().notNull(),
    password: text(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: at('accessTokenExpiresAt'),
    refreshTokenExpiresAt: at('refreshTokenExpiresAt'),
    scope: text(),
    ...times,
  }),
  verification: pgTable('verification', {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: at('expiresAt').notNull(),
    ...times,
  }),
}

/** The person's companies: two of them make the switch of accounts. */
export const company = pgTable('company', {
  person: text().notNull(),
  account: text().notNull(),
  name: text().notNull(),
  title: text().notNull(),
})

export const db = drizzle({ client: postgres(process.env.POSTGRES_URL!, { prepare: false, onnotice: () => {} }) })
