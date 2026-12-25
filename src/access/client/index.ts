import type { PageAbility } from '../index.ts'
import type { PageAccess } from '../types.ts'

export { can } from './can.ts'
export { type SessionClient, updateSessionUser } from './session-user.ts'
export { returnPath, signInRedirect, type SignInReturn, type SignInTarget, useSignInReturn } from './sign-in.ts'
export { provideAccess, type SessionStore } from './store.ts'
export { waitForSession } from './wait-for-session.ts'
export { type SessionHandlers, watchSession } from './watch-session.ts'

declare module 'nuxt/app' {
  interface PageMeta {
    /** `'public'`: the page is open without sign-in; `signInRedirect` reads this. */
    access?: PageAccess
    /** Who the page is open to. Without the permission: the 403 error page or a redirect to `stack.access.deniedRedirect`. */
    ability?: PageAbility
  }
}
