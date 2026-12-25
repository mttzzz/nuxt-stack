import { portal } from '@mttzzz/nuxt-stack/better-auth'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'

/* What is forgotten or configured differently in the portal: the test names it when starting the server. */
const has = (flaw: string): boolean => process.env.FIXTURE_FLAWS?.split(' ').includes(flaw) === true

/* Emails and database writes are visible in the server log. */
const written = (what: string) => ({
  create: {
    after: async () => {
      console.log(`[write] ${what}`)
    },
  },
})

export const auth = betterAuth({
  baseURL: process.env.FIXTURE_ORIGIN!,
  secret: 'fixture-secret-fixture-secret-fixture',
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  databaseHooks: { user: written('user'), session: written('session'), verification: written('verification') },
  rateLimit: { enabled: false },
  emailAndPassword: { enabled: has('password') },
  plugins: [
    ...(has('no-portal')
      ? []
      : [
          portal({
            open: has('password') ? ['/sign-in/email'] : [],
            unknownEmail: has('open-sign-up') ? 'allow' : 'refuse',
            codeQuota: { perHour: has('quota-spent') ? 0 : 1000, perDay: 1000 },
          }),
        ]),
    emailOTP({
      disableSignUp: !has('open-sign-up'),
      async sendVerificationOTP({ email }) {
        console.log(`[letter] ${email}`)
      },
    }),
  ],
})
