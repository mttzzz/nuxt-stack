import { expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'

import { mcp, requireMcpAuth } from '@better-auth/mcp'
import type { BetterAuthOptions } from 'better-auth'
import { jwt } from 'better-auth/plugins'

import { openPaths, portal } from '../../src/better-auth/index.ts'
import { ORIGIN, startServer } from './helpers/server.ts'

/* A PORTAL THAT AN EXTERNAL APP CONNECTS TO (OAuth 2.1, `mcp` plugin). The app knows one address, `/mcp`,
   and finds the rest itself.
   So the list from docs/sign-in.md is checked by a real connection: with it the connection succeeds, and
   without any one entry it breaks off. */

const RESOURCE = `${ORIGIN}/mcp`
const REDIRECT = 'https://assistant.example.com/callback'

/** Without these the app will not connect. */
const NEEDED = [
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server/api/auth',
  '/oauth2/authorize',
  '/oauth2/consent',
  '/oauth2/token',
  '/oauth2/revoke',
]
/** The same documents at the addresses the app tries if the first ones are missing. */
const FALLBACKS = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
]

const start = (open: string[], options?: BetterAuthOptions) =>
  startServer(
    [
      portal({ open, onClosed: () => undefined }),
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: '/auth/signin',
        consentPage: '/oauth/consent',
        resource: RESOURCE,
        scopes: ['openid', 'offline_access', 'data:read'],
        clientPrivileges: ({ user }) => user?.id === 'boss',
      }),
    ],
    options,
  )
type Server = ReturnType<typeof start>

async function json<Body>(response: Response, what: string): Promise<Body> {
  if (!response.ok) throw new Error(`${what}: ${String(response.status)}`)
  return response.json()
}

async function createClient({ auth, signIn }: Server): Promise<string> {
  const headers = new Headers({ cookie: await signIn('boss@example.com') })
  const body = {
    client_name: 'Assistant',
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    scope: 'offline_access data:read',
    resources: [RESOURCE],
  }
  // @ts-expect-error -- the helper's plugin list has no names, and the type does not know `mcp` server endpoints
  const client: { client_id: string } = await auth.api.adminCreateOAuthClient({ headers, body })
  return client.client_id
}

/** The connection from the first request without a token to access revocation. The person has not yet signed in to the portal. */
async function connect(server: Server, verification: { jwksUrl?: string } = {}): Promise<void> {
  const { auth, call, askCode, letters } = server
  const client = await createClient(server)
  const readData = requireMcpAuth(auth, () => new Response('данные'), { resource: RESOURCE, ...verification })

  /* Where everything is. */
  const refusal = await readData(new Request(RESOURCE))
  const resourceUrl = /resource_metadata="(?<url>[^"]+)"/u.exec(refusal.headers.get('www-authenticate') ?? '')
  const about = await json<{ authorization_servers: string[] }>(await call(resourceUrl!.groups!.url!), 'ресурс')
  const issuer = new URL(about.authorization_servers[0]!)
  const place = `${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`
  const { authorization_endpoint, token_endpoint, revocation_endpoint } = await json<Record<string, string>>(
    await call(place),
    'сервер авторизации',
  )

  /* The person: sign-in, consent and return to the app with a code. */
  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: client,
    redirect_uri: REDIRECT,
    scope: 'offline_access data:read',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'state-1',
    resource: RESOURCE,
  })
  const signInPage = await call(`${authorization_endpoint!}?${query}`)
  if (signInPage.status !== 302) throw new Error(`authorize: ${String(signInPage.status)}`)
  const signInUrl = new URL(signInPage.headers.get('location')!, ORIGIN)
  expect(signInUrl.pathname).toBe('/auth/signin')
  await askCode('anna@example.com')
  const signedIn = await call('/sign-in/email-otp', {
    method: 'POST',
    body: { email: 'anna@example.com', otp: letters.at(-1)?.otp, oauth_query: signInUrl.search.slice(1) },
  })
  const cookie = signedIn.headers.getSetCookie().map((item) => item.split(';', 1)[0])
  const consentUrl = new URL((await json<{ url: string }>(signedIn, 'вход')).url, ORIGIN)
  expect(consentUrl.pathname).toBe('/oauth/consent')
  const consent = await call('/oauth2/consent', {
    method: 'POST',
    headers: { cookie: cookie.join('; '), accept: 'application/json' },
    body: { accept: true, oauth_query: consentUrl.search.slice(1) },
  })
  const { url } = await json<{ url: string }>(consent, 'согласие')

  /* The app: token, data, refresh, revocation. */
  const post = (address: string, form: Record<string, string>) =>
    auth.handler(new Request(address, { method: 'POST', body: new URLSearchParams({ client_id: client, ...form }) }))
  const askToken = async (form: Record<string, string>) =>
    json<{ access_token: string; refresh_token: string }>(
      await post(token_endpoint!, { resource: RESOURCE, ...form }),
      'токен',
    )
  const issued = await askToken({
    grant_type: 'authorization_code',
    code: new URL(url).searchParams.get('code')!,
    code_verifier: verifier,
    redirect_uri: REDIRECT,
  })
  const headers = { authorization: `Bearer ${issued.access_token}` }
  const data = await readData(new Request(RESOURCE, { headers }))
  if (!data.ok) throw new Error(`данные: ${String(data.status)}`)
  const renewed = await askToken({ grant_type: 'refresh_token', refresh_token: issued.refresh_token })
  expect(renewed.access_token).not.toBe(issued.access_token)
  const revoked = await post(revocation_endpoint!, { token: renewed.refresh_token, token_type_hint: 'refresh_token' })
  if (!revoked.ok) throw new Error(`отзыв: ${String(revoked.status)}`)
  await expect(askToken({ grant_type: 'refresh_token', refresh_token: renewed.refresh_token })).rejects.toThrow('400')
}

test('с названными адресами приложение подключается, читает данные, продлевает доступ и отзывает его', async () => {
  const server = start([...NEEDED, ...FALLBACKS])
  await connect(server)
  expect(await openPaths(server.auth)).toEqual(expect.arrayContaining([...NEEDED, ...FALLBACKS]))
})

test('openPaths видит, чего приложению не хватит: ручки, которую называет документ, и самого документа', async () => {
  const without = (...missing: string[]) => openPaths(start(NEEDED.filter((path) => !missing.includes(path))).auth)
  await expect(without('/oauth2/revoke')).rejects.toThrow('называет закрытые ручки: /oauth2/revoke')
  await expect(without('/.well-known/oauth-authorization-server/api/auth')).rejects.toThrow('закрыт документ OAuth')
})

test.each(NEEDED)('без %s приложение получает 404', async (missing) => {
  await expect(connect(start(NEEDED.filter((path) => path !== missing)))).rejects.toThrow(/: 404$/u)
})

test('ключи по HTTP (`jwksUrl`) портал берёт у себя: закрыта /jwks — свой же токен проверить нечем', async () => {
  const connectWithOwnKeys = async (open: string[]) => {
    const server = start(open)
    const loopback = Bun.serve({ port: 0, fetch: server.auth.handler })
    try {
      await connect(server, { jwksUrl: `${loopback.url.origin}/api/auth/jwks` })
    } finally {
      await loopback.stop(true)
    }
  }
  await connectWithOwnKeys([...NEEDED, '/jwks'])
  await expect(connectWithOwnKeys(NEEDED)).rejects.toThrow('Jwks failed')
})

test('отказ, который некому вернуть, ведёт человека на /error: её открывают или задают errorURL', async () => {
  const refuse = async (options?: BetterAuthOptions) => {
    const { call } = start(NEEDED, options)
    const response = await call('/oauth2/authorize?response_type=code&client_id=stranger')
    return new URL(response.headers.get('location') ?? '')
  }
  const lost = await refuse()
  expect(lost.pathname).toBe('/api/auth/error')
  expect((await start(NEEDED).call(lost.href)).status).toBe(404)
  expect((await start([...NEEDED, '/error']).call(lost.href)).status).not.toBe(404)
  expect((await refuse({ onAPIError: { errorURL: `${ORIGIN}/` } })).pathname).toBe('/')
})
