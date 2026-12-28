import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'
import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'

const at = (name: string) => timestamp(name, { precision: 3, withTimezone: true })
const times = { createdAt: at('created_at').notNull(), updatedAt: at('updated_at').notNull() }

export const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull(),
  emailVerified: boolean('email_verified').notNull(),
  image: text(),
  role: text(),
  banned: boolean(),
  banReason: text('ban_reason'),
  banExpires: at('ban_expires'),
  ...times,
})
export const session = pgTable('session', {
  id: text().primaryKey(),
  token: text().notNull(),
  userId: text('user_id').notNull(),
  expiresAt: at('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  impersonatedBy: text('impersonated_by'),
  ...times,
})
export const account = pgTable('account', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull(),
  password: text(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: at('access_token_expires_at'),
  refreshTokenExpiresAt: at('refresh_token_expires_at'),
  scope: text(),
  ...times,
})
export const verification = pgTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: at('expires_at').notNull(),
  ...times,
})
export const members = pgTable('members', { person: text().notNull(), team: text().notNull() })

export const db = drizzle({ client: createPostgresClient({ applicationName: 'realtime-fixture' }) })
