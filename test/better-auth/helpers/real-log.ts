/* Real Better Auth, as in production, with the package's handler: prints a JSON array of `[level, text]` for
   everything the handler wrote. A separate process (log-handler.test.ts) because Better Auth reads
   `NODE_ENV` once, at load time. */
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'
import { DrizzleQueryError } from 'drizzle-orm'

import { clientAddressOptions, createBetterAuthLogHandler } from '../../../src/better-auth/index.ts'

const PUBLIC_ORIGIN = 'https://app.example.com'
const REAL_ADDRESS = { 'x-forwarded-for': '198.51.100.9' }
/* Real randomness: Better Auth writes its own warning for a weak secret. */
const SECRET = crypto.getRandomValues(new Uint8Array(32)).toHex()

const lines: [string, string][] = []
const write =
  (level: string) =>
  (message: string): void => {
    lines.push([level, message])
  }
const log = createBetterAuthLogHandler({
  logger: { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') },
  publicOrigin: PUBLIC_ORIGIN,
})

const tables = { user: [], session: [], account: [], verification: [] }

function start(baseURL: string) {
  const auth = betterAuth({
    baseURL,
    secret: SECRET,
    database: memoryAdapter(tables),
    emailAndPassword: { enabled: true },
    advanced: { ipAddress: clientAddressOptions },
    logger: { log },
  })
  return (path: string, headers: Record<string, string>, body?: object): Promise<Response> =>
    auth.handler(
      new Request(`${baseURL}/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? null : JSON.stringify(body),
      }),
    )
}

const request = start(PUBLIC_ORIGIN)
const misconfigured = start('https://old.example.com')
const login = { email: 'user@example.com', password: 'long-enough-password' }

/* Pod probe: a request that bypasses the gateway, without a client address. */
await request('/ok', {})
await request('/sign-in/email', { ...REAL_ADDRESS, origin: 'https://evil.example' }, login)
await misconfigured('/sign-in/email', { ...REAL_ADDRESS, origin: PUBLIC_ORIGIN }, login)

const signedUp = await request('/sign-up/email', { ...REAL_ADDRESS, origin: PUBLIC_ORIGIN }, { ...login, name: 'User' })
const cookie = signedUp.headers
  .getSetCookie()
  .map((item) => item.split(';', 1)[0])
  .join('; ')
Object.defineProperty(tables, 'session', {
  get: () => {
    throw new DrizzleQueryError('select "token" from "sessions"', [], new Error('connect ECONNREFUSED 192.0.2.1:5432'))
  },
})
await request('/get-session', { ...REAL_ADDRESS, cookie })

/* Sign-in only by an emailed code: the other doors are closed, but Better Auth has the endpoints anyway. */
const codeOnly = betterAuth({
  baseURL: PUBLIC_ORIGIN,
  secret: SECRET,
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  advanced: { ipAddress: clientAddressOptions },
  rateLimit: { enabled: false },
  plugins: [emailOTP({ sendVerificationOTP: () => Promise.resolve() })],
  logger: { log },
})
const statuses: number[] = []
async function knock(path: string, body?: object, headers: Record<string, string> = {}): Promise<void> {
  const response = await codeOnly.handler(
    new Request(`${PUBLIC_ORIGIN}/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', origin: PUBLIC_ORIGIN, ...REAL_ADDRESS, ...headers },
      body: body === undefined ? null : JSON.stringify(body),
    }),
  )
  statuses.push(response.status)
}
await knock('/sign-in/email', login)
await knock('/send-verification-email', { email: login.email })
await knock('/request-password-reset', { email: login.email })
await knock('/sign-in/social', { provider: 'google' })
await knock('/callback/google')
await knock('/callback/google?code=1&state=made-up')
await knock('/email-otp/send-verification-otp', { email: login.email, type: 'change-email' })
await knock('/sign-in/email', login, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })
lines.push(['ответы', statuses.join(' ')])

process.stdout.write(JSON.stringify(lines))
