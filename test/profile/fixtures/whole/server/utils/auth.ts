import { portal } from '@mttzzz/nuxt-stack/better-auth'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'

import { db, schema } from './db'

export const auth = betterAuth({
  secret: 'test-secret-test-secret-test-secret',
  trustedOrigins: ['http://127.0.0.1:*'],
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  emailAndPassword: {
    enabled: true,
    /* Nothing is verified by hashing here, and scrypt is slow. */
    password: { hash: async (password) => password, verify: async ({ hash, password }) => hash === password },
  },
  rateLimit: { enabled: false },
  plugins: [portal({ open: ['/sign-in/email', '/admin/impersonate-user'] }), admin()],
})
