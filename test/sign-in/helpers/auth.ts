import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { createAuthClient } from 'better-auth/client'
import { emailOTPClient } from 'better-auth/client/plugins'
import { emailOTP } from 'better-auth/plugins'

/* A real Better Auth in the test process, server and client; only the failure between them is faked. */

const ORIGIN = 'https://app.example.com'

let visitors = 0

export interface Server {
  /** While set, requests do not reach Better Auth: this answers instead. */
  fault: (() => Response) | undefined
  /** Request paths, in order. */
  requests: string[]
  /** The code last sent to the address. */
  codes: Map<string, string>
}

export const SEND = '/api/auth/email-otp/send-verification-otp'
export const VERIFY = '/api/auth/sign-in/email-otp'

export function startAuth({ rateLimit = false } = {}) {
  const server: Server = { fault: undefined, requests: [], codes: new Map() }
  /* The rate limit counters last for the whole process: each test stand has its own visitor. */
  visitors += 1
  const visitor = `203.0.113.${visitors}`
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-test',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    rateLimit: { enabled: rateLimit, storage: 'memory' },
    advanced: { ipAddress: { ipAddressHeaders: ['x-forwarded-for'] } },
    logger: { disabled: true },
    plugins: [
      emailOTP({
        async sendVerificationOTP({ email, otp }) {
          server.codes.set(email, otp)
        },
      }),
    ],
  })
  const client = createAuthClient({
    baseURL: ORIGIN,
    plugins: [emailOTPClient()],
    fetchOptions: {
      async customFetchImpl(input: string | URL | Request, init?: RequestInit) {
        const request = new Request(input, init)
        request.headers.set('origin', ORIGIN)
        request.headers.set('x-forwarded-for', visitor)
        server.requests.push(new URL(request.url).pathname)
        return server.fault === undefined ? auth.handler(request) : server.fault()
      },
    },
  })
  return { server, client }
}

/** A network drop: browsers word the error differently, the text here matches no browser's. */
export const cut = (): Response => {
  throw new TypeError('оборвалось как угодно')
}

export const refuse =
  (status: number, body: object | string, headers: Record<string, string> = {}) =>
  (): Response =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })
