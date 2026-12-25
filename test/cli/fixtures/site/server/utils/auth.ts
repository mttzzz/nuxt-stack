import { portal } from '@mttzzz/nuxt-stack/better-auth'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'

/* Что в портале забыли или настроили иначе: называет тест, при запуске сервера. */
const has = (flaw: string): boolean => process.env.FIXTURE_FLAWS?.split(' ').includes(flaw) === true

/* Письма и записи в базу видно в журнале сервера. */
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
  plugins: [
    ...(has('no-portal')
      ? []
      : [
          portal({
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
