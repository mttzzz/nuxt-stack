import { defineRelations } from 'drizzle-orm'
import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'

import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'

/* A real Postgres and Better Auth tables with the admin plugin, as in the projects: `country` is their own session column. */

const at = (name: string) => timestamp(name, { precision: 3, withTimezone: true })

export const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean('email_verified').notNull(),
  image: text(),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at').notNull(),
  role: text(),
  banned: boolean(),
  banReason: text('ban_reason'),
  banExpires: at('ban_expires'),
})

export const session = pgTable('session', {
  id: text().primaryKey(),
  token: text().notNull().unique(),
  userId: text('user_id').notNull(),
  expiresAt: at('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  impersonatedBy: text('impersonated_by'),
  country: text(),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at'),
})

/* In some projects the session key is a `uuid`: Postgres answers an invalid one with an error, not an empty result. */
export const uuidSession = pgTable('uuid_session', {
  id: uuid().primaryKey(),
  token: text().notNull().unique(),
  userId: text('user_id').notNull(),
  expiresAt: at('expires_at').notNull(),
  impersonatedBy: text('impersonated_by'),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at'),
})

/* Better Auth without the admin plugin: there is no "who signed in as this person" column. */
export const plainSession = pgTable('plain_session', {
  id: text().primaryKey(),
  token: text().notNull().unique(),
  userId: text('user_id').notNull(),
  expiresAt: at('expires_at').notNull(),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at'),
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
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at').notNull(),
})

export const verification = pgTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: at('expires_at').notNull(),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at').notNull(),
})

export const schema = { user, session, account, verification }

/* There are no foreign keys: a test must be able to delete a user while leaving their sessions. */
const TABLES = `
drop table if exists "user", "session", "account", "verification", "uuid_session", "plain_session";
create table "plain_session" (
  id text primary key, token text not null unique, user_id text not null, expires_at timestamptz(3) not null,
  created_at timestamptz(3) not null, updated_at timestamptz(3)
);
create table "uuid_session" (
  id uuid primary key, token text not null unique, user_id text not null, expires_at timestamptz(3) not null,
  impersonated_by text, created_at timestamptz(3) not null, updated_at timestamptz(3)
);
create table "user" (
  id text primary key, name text not null, email text not null unique, email_verified boolean not null, image text,
  created_at timestamptz(3) not null, updated_at timestamptz(3) not null, role text, banned boolean, ban_reason text,
  ban_expires timestamptz(3)
);
create table "session" (
  id text primary key, token text not null unique, user_id text not null, expires_at timestamptz(3) not null, ip_address text,
  user_agent text, impersonated_by text, country text, created_at timestamptz(3) not null, updated_at timestamptz(3)
);
create table "account" (
  id text primary key, account_id text not null, provider_id text not null, user_id text not null, password text,
  access_token text, refresh_token text, id_token text, access_token_expires_at timestamptz(3),
  refresh_token_expires_at timestamptz(3), scope text, created_at timestamptz(3) not null, updated_at timestamptz(3) not null
);
create table "verification" (
  id text primary key, identifier text not null, value text not null, expires_at timestamptz(3) not null,
  created_at timestamptz(3) not null, updated_at timestamptz(3) not null
);
`

/* With relations, as in the projects: this also checks that the type of their `db` fits the package. */
const relations = defineRelations(schema)

export interface SessionsDatabase extends TestDatabase {
  db: PostgresJsDatabase<typeof relations>
  clear: () => Promise<void>
}

export async function openSessionsDatabase(number: number): Promise<SessionsDatabase> {
  const database = await openTestDatabase(number)
  await database.client.unsafe(TABLES)
  return {
    ...database,
    db: drizzle({ client: database.client, relations }),
    async clear() {
      await database.client`truncate "user", "session", "account", "verification", "plain_session"`
    },
  }
}
