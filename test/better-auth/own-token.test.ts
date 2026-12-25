import { describe, expect, test } from 'bun:test'

import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth'
import { admin, customSession, jwt } from 'better-auth/plugins'

import { portal } from '../../src/better-auth/index.ts'
import { startServer } from './helpers/server.ts'

/* The session token lives in an HttpOnly cookie so that the scripts of the page cannot read it: no answer over HTTP hands it over, while
   the server keeps comparing tokens through `auth.api.*`. Asked of the real Better Auth, the tokens to look for taken from its table. */

type Tables = Record<string, Record<string, unknown>[]>

/** The JSON of a successful answer that carries none of the session tokens. */
async function bare({ tables }: { tables: Tables }, asked: Promise<Response>): Promise<unknown> {
  const response = await asked
  const text = await response.text()
  expect(response.status, text).toBe(200)
  const tokens = tables.session!.map(({ token }) => String(token))
  expect(tokens).not.toBeEmpty()
  for (const token of tokens) expect(text).not.toContain(token)
  return JSON.parse(text)
}

const cookiesAfter = (response: Response, previous = ''): string => {
  const pairs = [...previous.split('; '), ...response.headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0]!)]
  return [...new Map(pairs.filter(Boolean).map((pair) => [pair.split('=')[0], pair])).values()].join('; ')
}

const withFields = customSession(async ({ user, session }) => ({ user: { ...user, permissions: [] }, session }))

describe.each<[string, BetterAuthPlugin[], Pick<BetterAuthOptions, 'session'>]>([
  ['as it is', [], {}],
  ['with customSession', [withFields], {}],
  ['from the cookie cache', [], { session: { cookieCache: { enabled: true } } }],
])('/get-session %s', (_name, plugins, options) => {
  test('has no token over HTTP, and the server call keeps it', async () => {
    const server = startServer([portal(), ...plugins], options)
    const cookie = await server.signIn('anna@example.com')
    if (options.session?.cookieCache) expect(cookie).toContain('session_data')

    const answer = await bare(server, server.call('/get-session', { headers: { cookie } }))
    expect(answer).toMatchObject({ user: { id: 'anna' }, session: { userId: 'anna' } })

    const read = await server.auth.api.getSession({ headers: new Headers({ cookie }) })
    expect(read?.session.token).toBe(String(server.tables.session![0]!.token))
  })
})

test('a sign-in by code answers without the token, and its cookie signs in', async () => {
  const server = startServer([portal()])
  const email = 'anna@example.com'
  const code = () => server.auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } })
  const enter = (otp: string) => server.call('/sign-in/email-otp', { method: 'POST', body: { email, otp } })

  await code()
  const refused = await enter('000000x')
  expect([refused.status, (await refused.json()).code]).toEqual([400, 'INVALID_OTP'])

  const response = await enter(await code())
  const cookie = cookiesAfter(response)
  expect(await bare(server, Promise.resolve(response))).toMatchObject({ user: { id: 'anna' } })
  expect(await bare(server, server.call('/get-session', { headers: { cookie } }))).toMatchObject({
    user: { id: 'anna' },
  })

  const asked = await server.auth.api.signInEmailOTP({ body: { email, otp: await code() } })
  expect(asked.token).toBe(String(server.tables.session!.at(-1)!.token))
})

test('impersonation and its end answer without tokens; asked by the server, even as a Response, they keep them', async () => {
  const server = startServer([portal({ open: ['/admin/impersonate-user', '/admin/stop-impersonating'] }), admin()])
  const cookie = await server.signIn('boss@example.com')
  const post = (path: string, body: object, as: string) =>
    server.call(path, { method: 'POST', body, headers: { cookie: as } })

  const entered = await post('/admin/impersonate-user', { userId: 'anna' }, cookie)
  const visit = cookiesAfter(entered, cookie)
  expect(await bare(server, Promise.resolve(entered))).toMatchObject({
    user: { id: 'anna' },
    session: { impersonatedBy: 'boss' },
  })
  expect(await bare(server, post('/admin/stop-impersonating', {}, visit))).toMatchObject({ user: { id: 'boss' } })

  /* The helper types `api` without the endpoints of the plugins it was given. */
  const { impersonateUser } = server.auth.api as unknown as {
    impersonateUser: (input: { headers: Headers; body: { userId: string }; asResponse: true }) => Promise<Response>
  }
  const response = await impersonateUser({
    headers: new Headers({ cookie }),
    body: { userId: 'anna' },
    asResponse: true,
  })
  const { session } = (await response.json()) as { session: { token: string } }
  expect(session.token).toBe(String(server.tables.session!.at(-1)!.token))
})

test('lists of sessions the portal opens come without tokens', async () => {
  const server = startServer([portal({ open: ['/list-sessions', '/admin/list-user-sessions'] }), admin()])
  const cookie = await server.signIn('boss@example.com')
  await server.signIn('anna@example.com')

  const own = await bare(server, server.call('/list-sessions', { headers: { cookie } }))
  expect(own).toMatchObject([{ userId: 'boss' }])
  const theirs = await bare(
    server,
    server.call('/admin/list-user-sessions', { method: 'POST', body: { userId: 'anna' }, headers: { cookie } }),
  )
  expect(theirs).toMatchObject({ sessions: [{ userId: 'anna' }] })
})

test('other tokens stay: the JWT of /token is what was asked for', async () => {
  const server = startServer([portal({ open: ['/token'] }), jwt()])
  const cookie = await server.signIn('anna@example.com')
  const { token } = (await (await server.call('/token', { headers: { cookie } })).json()) as { token: string }
  expect(token.split('.')).toHaveLength(3)
})
