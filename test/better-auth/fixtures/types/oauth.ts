import { mcp, requireMcpAuth } from '@better-auth/mcp'
import { betterAuth } from 'better-auth'
import { customSession, emailOTP, jwt } from 'better-auth/plugins'

import { openPaths, portal } from '../../../../src/better-auth/index.ts'

/* A portal that an external application connects to. */
const auth = betterAuth({
  plugins: [
    portal({ open: ['/oauth2/authorize', '/oauth2/consent', '/oauth2/token', '/jwks'] }),
    jwt({ disableSettingJwtHeader: true }),
    mcp({ loginPage: '/auth/signin', consentPage: '/oauth/consent', resource: 'https://app.example.com/mcp' }),
    customSession(async ({ user, session }) => ({ user: { ...user, role: 'owner' as const }, session })),
    emailOTP({ sendVerificationOTP: () => Promise.resolve() }),
  ],
})

export const paths = openPaths(auth)
export const door = requireMcpAuth(auth, () => new Response(), { resource: 'https://app.example.com/mcp' })
export const role: 'owner' | undefined = (await auth.api.getSession({ headers: new Headers() }))?.user.role
export const client = auth.api.adminCreateOAuthClient({ body: { redirect_uris: ['https://example.com/callback'] } })
// @ts-expect-error -- the body of a plugin endpoint is type-checked
void auth.api.adminCreateOAuthClient({ body: { redirect: 'https://example.com/callback' } })
