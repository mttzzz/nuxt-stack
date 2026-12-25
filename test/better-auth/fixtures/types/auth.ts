import { betterAuth } from 'better-auth'
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { admin, customSession, emailOTP, type SessionWithImpersonatedBy } from 'better-auth/plugins'

import { openPaths, portal } from '../../../../src/better-auth/index.ts'
import { byRank, definePeoplePolicy } from '../../../../src/people/index.ts'

export const peoplePolicy = definePeoplePolicy({ outranks: byRank(['user', 'admin']), owner: 'owner@example.com' })

/* Конфиг портала: `portal()` стоит в том же списке, что и плагины, чьи типы нужны вкладке. */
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
  // @ts-expect-error -- права — список, а не что угодно
  void (current?.user.permissions satisfies number | undefined)
  await auth.api.impersonateUser({ headers, body: { userId: 'u1' } })
  // @ts-expect-error -- тело ручки плагина проверено
  await auth.api.impersonateUser({ headers, body: { user: 'u1' } })
  // @ts-expect-error -- такой ручки нет ни у кого
  void auth.api.noSuchEndpoint
  return openPaths(auth)
}
