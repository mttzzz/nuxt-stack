/* A VISIT («enter as») WITH NOBODY TO RETURN TO. The administrator has signed out on another device meanwhile, or is gone himself: Better Auth
   refuses the way back with a 500 for ever, and the visit goes on with no way out. */

import type { createAuthMiddleware } from 'better-auth/api'
import { getSessionFromCtx } from 'better-auth/api'
import { deleteSessionCookie, expireCookie } from 'better-auth/cookies'

export const VISIT_END_PATH = '/admin/stop-impersonating'

/**
 * For the `before` hook of Better Auth: such a visit ends, and the answer is the 401 of an ended session. Return what it returns. `portal()` has
 * it inside.
 */
export async function endLostVisit(ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]) {
  if (ctx.path !== VISIT_END_PATH) return undefined
  const visit = await getSessionFromCtx<object, { impersonatedBy?: string | null }>(ctx)
  if (!visit?.session.impersonatedBy) return undefined
  const { internalAdapter, createAuthCookie, secret } = ctx.context
  const cookie = createAuthCookie('admin_session')
  const kept = await ctx.getSignedCookie(cookie.name, secret)
  const own = kept ? await internalAdapter.findSession(kept.split(':', 1)[0]!) : null
  if (own?.session.userId === visit.session.impersonatedBy) return undefined

  await internalAdapter.deleteSession(visit.session.token)
  deleteSessionCookie(ctx)
  expireCookie(ctx, cookie)
  /* Returned, not thrown: the cookies go along only so. */
  return ctx.error('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'The visit has ended' })
}
