import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'

/* Настоящий Better Auth с входом по коду, люди заведены заранее. База в памяти: `portal()` о ней ничего не знает. */

export const ORIGIN = 'https://app.example.com'

/* Better Auth и плагины `organization`, `jwt` и `mcp`. */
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
  /** Войти может и тот, кого в базе нет. */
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

  /** Запрос снаружи: `path` — под `/api/auth`, а адрес целиком — как есть. */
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

  /** Вход во вкладке. Код выдаёт сервер, а не письмо: их число ограничено. Ответ — cookie. */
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
