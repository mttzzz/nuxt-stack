/* Better Auth endpoints for `disabledPaths`, for a project without `portal()`; the ban does not affect
   server-side `auth.api.*` calls.
   Sessions: they give the browser tokens of other devices and people, revoke by such a token or sign out
   all devices, including from an impersonated sign-in. `createSessions` from `/sessions` replaces them.
   `/update-user`: writes `name` and `image` bypassing the project's checks, and a project, when changing
   the picture, deletes the file at the previous `image`.
   `/admin/*`: they change people bypassing the project's rules (who bans whom, who gets which role) and
   return their rows in full. Impersonation and exiting it are open. */

export const CLOSED_AUTH_PATHS: string[] = [
  '/list-sessions',
  '/revoke-session',
  '/revoke-sessions',
  '/update-user',
  '/admin/ban-user',
  '/admin/create-user',
  '/admin/get-user',
  '/admin/has-permission',
  '/admin/list-user-sessions',
  '/admin/list-users',
  '/admin/remove-user',
  '/admin/revoke-user-session',
  '/admin/revoke-user-sessions',
  '/admin/set-role',
  '/admin/set-user-password',
  '/admin/unban-user',
  '/admin/update-user',
]

/* Separate: tabs of the previous build still call this endpoint, and the Better Auth client does not throw
   on failure, so the old code would show success on a 404.
   Close it in a release later than the one where the page switched to `revokeOthers`. */
export const REVOKE_OTHER_SESSIONS_PATH = '/revoke-other-sessions'
