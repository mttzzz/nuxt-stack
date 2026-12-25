import { betterAuth } from 'better-auth'
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { admin, customSession, emailOTP, type SessionWithImpersonatedBy } from 'better-auth/plugins'

import { openPaths, portal } from '../../../../src/better-auth/index.ts'
import { byRank, definePeoplePolicy } from '../../../../src/people/index.ts'

export const peoplePolicy = definePeoplePolicy({ outranks: byRank(['user', 'admin']), owner: 'owner@example.com' })

/* Portal config: `portal()` is in the same list as the plugins whose types the tab needs. */
export const auth = betterAuth({
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const person = { id: String(ctx.body?.userId), role: 'user', email: 'user@example.com' }
      const me = await getSessionFromCtx<{ role: string }, { impersonatedBy: string | null }>(ctx)
      const words = peoplePolicy.refusal(me, person, 'impersonate')
      if (words) throw ctx.error('FORBIDDEN', { message: words })
    }),
  },
  plugins: [
    portal({ open: ['/admin/impersonate-user', '/admin/stop-impersonating'] }),
    admin(),
    customSession(async ({ user, session }) => ({
      user: { ...user, permissions: ['viewUsers'], partner: { id: 'p1' } },
      session: { ...session, impersonatedBy: (session as SessionWithImpersonatedBy).impersonatedBy ?? null },
    })),
    emailOTP({ sendVerificationOTP: () => Promise.resolve() }),
  ],
})

export type SessionUser = typeof auth.$Infer.Session.user

export async function onServer(headers: Headers): Promise<string[]> {
  const current = await auth.api.getSession({ headers })
  // @ts-expect-error -- permissions are a list, not just anything
  void (current?.user.permissions satisfies number | undefined)
  await auth.api.impersonateUser({ headers, body: { userId: 'u1' } })
  // @ts-expect-error -- the body of a plugin endpoint is type-checked
  await auth.api.impersonateUser({ headers, body: { user: 'u1' } })
  // @ts-expect-error -- nobody has such an endpoint
  void auth.api.noSuchEndpoint
  return openPaths(auth)
}
