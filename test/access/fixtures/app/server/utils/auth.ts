import {
  clientAddressOptions,
  createBetterAuthLogHandler,
  portal,
  rethrowSessionReadFailure,
} from '@mttzzz/nuxt-stack/better-auth'
import { createLogger } from '@mttzzz/nuxt-stack/logger'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { customSession, emailOTP } from 'better-auth/plugins'
import { eq } from 'drizzle-orm'

import { db, profiles, schema } from './db'

/* No row: the user was deleted while their session is still alive. */
async function readProfile(userId: string) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId))
  return profile
}

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET!,
  /* `localhost` is for WebKit: it cannot be made to reach our own server under any other name. */
  trustedOrigins: ['http://app.example.test:*', 'http://localhost:*'],
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  emailAndPassword: { enabled: true },
  rateLimit: { enabled: false },
  /* Every read extends the session: every response has a new cookie. */
  session: { updateAge: 0 },
  advanced: { ipAddress: clientAddressOptions },
  logger: {
    log: createBetterAuthLogHandler({ logger: createLogger('auth'), publicOrigin: 'http://app.example.test' }),
  },
  plugins: [
    /* The tab of this fixture lives behind `portal()`: its early request of the session, its sign-in and sign-out read answers without the
       session token. Named beyond the sign-in: what the fixture's tests call. */
    portal({ open: ['/sign-up/email', '/sign-in/email', '/update-user'] }),
    /* There is nowhere to send it: the test reads the code from the database. */
    emailOTP({ async sendVerificationOTP() {} }),
    customSession(async ({ session, user }) => {
      const profile = await readProfile(user.id).catch(rethrowSessionReadFailure)
      return { session, user: profile ? { ...user, ...profile } : { permissions: [] } }
    }),
  ],
})
