import { portal } from '@mttzzz/nuxt-stack/better-auth'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'

import { account, db, session, user, verification } from './db'

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET!,
  database: drizzleAdapter(db, { provider: 'pg', schema: { account, session, user, verification } }),
  emailAndPassword: { enabled: true },
  rateLimit: { enabled: false },
  /* An ended session passes as a live one from this cookie. */
  session: { cookieCache: { enabled: true, maxAge: 300 }, updateAge: 0 },
  plugins: [portal({ open: ['/sign-up/email', '/sign-in/email', '/admin/impersonate-user'] }), admin()],
})
