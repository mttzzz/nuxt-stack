import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'

/** The latest code for each address: the fixture sends no emails. */
export const codes = new Map<string, string>()

export const auth = betterAuth({
  secret: 'fixture-secret-fixture-secret-fixture',
  baseURL: 'http://127.0.0.1',
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  rateLimit: { enabled: false },
  /* The server port is not known in advance. The prefix is custom: the package does not ask for the cookie name. */
  advanced: { cookiePrefix: 'my-app', disableOriginCheck: true, disableCSRFCheck: true },
  logger: { disabled: true },
  plugins: [
    emailOTP({
      async sendVerificationOTP({ email, otp }) {
        codes.set(email, otp)
      },
    }),
  ],
})
