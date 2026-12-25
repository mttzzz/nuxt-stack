import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'

/* Real Better Auth with code sign-in, people created in advance. In-memory database: `portal()` knows nothing about it. */

export const ORIGIN = 'https://app.example.com'

/* Better Auth and the `organization`, `jwt` and `mcp` plugins. */
const TABLES = [
  'session',
  'account',
  'verification',
  'organization',
  'member',
  'invitation',
  'jwks',
  'oauthClient',
  'oauthResource',
  'oauthClientResource',
  'oauthRefreshToken',
  'oauthAccessToken',
  'oauthConsent',
  'oauthClientAssertion',
]

interface CallOptions {
  method?: string
  body?: object
  headers?: Record<string, string>
}

type Options = Omit<BetterAuthOptions, 'plugins'> & {
  /** Even someone who is not in the database can sign in. */
  signUp?: boolean
}

const person = (id: string, fields: object = {}) => ({
  id,
  name: id,
  email: `${id}@example.com`,
  emailVerified: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  role: 'user',
  banned: false,
  ...fields,
})

export function startServer(plugins: BetterAuthPlugin[], { signUp = false, ...options }: Options = {}) {
  const letters: { email: string; otp: string }[] = []
  const tables: Record<string, Record<string, unknown>[]> = {
    ...Object.fromEntries(TABLES.map((name) => [name, []])),
    user: [person('anna'), person('boss', { role: 'admin' }), person('exile', { banned: true })],
  }
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-test',
    database: memoryAdapter(tables),
    rateLimit: { enabled: false },
    logger: { disabled: true },
    ...options,
    plugins: [
      ...plugins,
      emailOTP({
        disableSignUp: !signUp,
        async sendVerificationOTP({ email, otp }) {
          letters.push({ email, otp })
        },
      }),
    ],
  })

  /** A request from outside: `path` is under `/api/auth`, while a full URL is used as is. */
  const call = (path: string, { method = 'GET', body, headers }: CallOptions = {}): Promise<Response> =>
    auth.handler(
      new Request(path.startsWith('https:') ? path : `${ORIGIN}/api/auth${path}`, {
        method,
        headers: { origin: ORIGIN, ...(body && { 'content-type': 'application/json' }), ...headers },
        ...(body && { body: JSON.stringify(body) }),
      }),
    )
  const askCode = (email: string, headers: Record<string, string> = {}): Promise<Response> =>
    call('/email-otp/send-verification-otp', { method: 'POST', body: { email, type: 'sign-in' }, headers })

  /** Sign-in in a tab. The server issues the code, not an email: their number is limited. Returns the cookie. */
  async function signIn(email: string, headers: Record<string, string> = {}): Promise<string> {
    const otp = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } })
    const response = await call('/sign-in/email-otp', { method: 'POST', body: { email, otp }, headers })
    if (!response.ok) throw new Error(`вход не удался: ${String(response.status)} ${await response.text()}`)
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';', 1)[0])
      .join('; ')
  }

  return { auth, tables, letters, call, askCode, signIn }
}
