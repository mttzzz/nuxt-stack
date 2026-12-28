import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'

import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { admin } from 'better-auth/plugins'
import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'

import { sessionsTogether } from '../../src/better-auth/index.ts'
import { createPostgresClient } from '../../src/postgres/client.ts'
import { openTestDatabase } from '../jobs/database.ts'

/* A real Better Auth on a real Postgres: what many sessions cost, and that each is what `getSession` says of it. */

const SECRET = 'test-secret-test-secret-test-secret-test'
const NAME = '__Secure-better-auth.session_token'

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3 }).notNull()
const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull(),
  emailVerified: boolean('email_verified').notNull(),
  image: text(),
  createdAt: at('created_at'),
  updatedAt: at('updated_at'),
  role: text(),
  banned: boolean(),
  banReason: text('ban_reason'),
  banExpires: timestamp('ban_expires', { withTimezone: true, precision: 3 }),
  pin: text(),
})
const session = pgTable('session', {
  id: text().primaryKey(),
  token: text().notNull(),
  userId: text('user_id').notNull(),
  expiresAt: at('expires_at'),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  impersonatedBy: text('impersonated_by'),
  createdAt: at('created_at'),
  updatedAt: at('updated_at'),
})
/* Better Auth asks for them at the first `getSession`. */
const account = pgTable('account', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull(),
  password: text(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text(),
  createdAt: at('created_at'),
  updatedAt: at('updated_at'),
})
const verification = pgTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: at('expires_at'),
  createdAt: at('created_at'),
  updatedAt: at('updated_at'),
})

const database = await openTestDatabase(99)
const client = createPostgresClient({ applicationName: 'sessions-together', url: database.url })
const statements: string[] = []
const db = drizzle({ client, logger: { logQuery: (query) => void statements.push(query) } })

const make = (joins: boolean) =>
  betterAuth({
    baseURL: 'https://app.example.com',
    secret: SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification } }),
    logger: { disabled: true },
    advanced: { database: { joins } },
    user: { additionalFields: { pin: { type: 'string', required: false, returned: false } } },
    plugins: [admin()],
  })

const headersOf = (token: string, secret = SECRET) =>
  new Headers({
    cookie: `theme=dark; ${NAME}=${encodeURIComponent(`${token}.${createHmac('sha256', secret).update(token).digest('base64')}`)}`,
  })

beforeAll(async () => {
  await database.client.unsafe(`
    drop table if exists "user", "session";
    create table "user" (
      id text primary key, name text not null, email text not null, email_verified boolean not null, image text,
      created_at timestamptz(3) not null, updated_at timestamptz(3) not null, role text, banned boolean, ban_reason text,
      ban_expires timestamptz(3), pin text
    );
    create table "session" (
      id text primary key, token text not null unique, user_id text not null, expires_at timestamptz(3) not null, ip_address text,
      user_agent text, impersonated_by text, created_at timestamptz(3) not null, updated_at timestamptz(3) not null
    )`)
  await database.client`
    insert into "user" select 'u' || g, 'u' || g, 'u' || g || '@example.com', true, null, now(), now(), 'user', false, null, null, '1234'
    from generate_series(1, 1500) g`
  await database.client`update "user" set banned = true, ban_reason = 'left' where id = 'u2'`
  await database.client`
    insert into "session" select 's' || g, 't' || g, 'u' || g, now() + interval '7 days', null, null, null, now(), now()
    from generate_series(1, 1500) g`
  await database.client`
    insert into "session" values
      ('second', 'second', 'u1', now() + interval '7 days', null, null, null, now(), now()),
      ('ended', 'ended', 'u3', now() - interval '1 second', null, null, null, now(), now()),
      ('as', 'as', 'u4', now() + interval '1 hour', null, null, 'u5', now(), now()),
      ('nobody', 'nobody', 'gone', now() + interval '7 days', null, null, null, now(), now())`
})
beforeEach(() => void statements.splice(0))
afterAll(async () => {
  await Promise.all([client.end(), database.client.end()])
})

test.each([false, true])('1,500 people are two statements, with `joins` %p', async (joins) => {
  const readMany = sessionsTogether(make(joins))
  const found = await readMany(Array.from({ length: 1500 }, (_, index) => headersOf(`t${String(index + 1)}`)))
  expect(found.map((one) => one?.user)).toEqual(
    found.map((_, index) => expect.objectContaining({ id: `u${String(index + 1)}` })),
  )
  expect(statements).toHaveLength(2)
})

test('each is what `getSession` says: ended, of nobody, forged, of a banned one, «enter as», a hidden field', async () => {
  const auth = make(false)
  const all = [
    ...['t1', 't2', 'second', 'as', 'nobody', 'unknown', 'ended'].map((token) => headersOf(token)),
    headersOf('t1', 'another-secret-another-secret-another'),
    new Headers(),
  ]
  const together = await sessionsTogether(auth)(all)
  /* Alone after it: `getSession` deletes what has ended. A renewal is all it does beside. */
  const alone = await Promise.all(
    all.map((headers) => auth.api.getSession({ headers, query: { disableRefresh: true } })),
  )
  expect(together).toEqual(alone)
  expect(together.map((one) => one?.session.id)).toEqual(['s1', 's2', 'second', 'as', ...Array(5)])
  expect(together[1]!.user).toMatchObject({ banned: true, banReason: 'left' })
  expect(together[3]!.session.impersonatedBy).toBe('u5')
  expect(together[0]!.user).not.toHaveProperty('pin')
})

test('nobody with a cookie: no statement at all', async () => {
  expect(await sessionsTogether(make(false))([new Headers(), headersOf('t1', 'x')])).toEqual([null, null])
  expect(statements).toEqual([])
})

test('sessions kept outside the database are found there', async () => {
  const kept = new Map<string, string>()
  const auth = betterAuth({
    baseURL: 'https://app.example.com',
    secret: SECRET,
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    logger: { disabled: true },
    emailAndPassword: { enabled: true },
    secondaryStorage: {
      getAndDelete: (key) => {
        const value = kept.get(key)
        kept.delete(key)
        return value
      },
      increment: () => 1,
      get: (key) => kept.get(key),
      set: (key, value) => void kept.set(key, value),
      delete: (key) => void kept.delete(key),
    },
  })
  const { token, user: anna } = await auth.api.signUpEmail({
    body: { name: 'anna', email: 'anna@example.com', password: 'password-123' },
  })
  expect(await sessionsTogether(auth)([headersOf(token!)])).toMatchObject([
    { user: { id: anna.id }, session: { token } },
  ])
})
