import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'
import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'

const times = { createdAt: timestamp().notNull(), updatedAt: timestamp().notNull() }

export const schema = {
  user: pgTable('user', {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull(),
    emailVerified: boolean().notNull(),
    image: text(),
    ...times,
  }),
  session: pgTable('session', {
    id: text().primaryKey(),
    token: text().notNull(),
    userId: text().notNull(),
    expiresAt: timestamp().notNull(),
    ipAddress: text(),
    userAgent: text(),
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
    accessTokenExpiresAt: timestamp(),
    refreshTokenExpiresAt: timestamp(),
    scope: text(),
    ...times,
  }),
  verification: pgTable('verification', {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp().notNull(),
    ...times,
  }),
}

/* Permissions are kept apart from the Better Auth tables: only `customSession` reads them. */
export const profiles = pgTable('profiles', {
  userId: text().primaryKey(),
  banned: boolean().notNull(),
  permissions: text().array().notNull(),
  partnerId: text(),
})

export const db = drizzle({ client: createPostgresClient({ applicationName: 'access-fixture' }) })
