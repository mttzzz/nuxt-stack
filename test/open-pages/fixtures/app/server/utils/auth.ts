import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'

/** Последний код на каждый адрес: писем фикстура не шлёт. */
export const codes = new Map<string, string>()

export const auth = betterAuth({
  secret: 'fixture-secret-fixture-secret-fixture',
  baseURL: 'http://127.0.0.1',
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  rateLimit: { enabled: false },
  /* Порт сервера заранее не известен. Приставка своя: имени cookie пакет не спрашивает. */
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
