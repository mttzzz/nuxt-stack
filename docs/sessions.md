# Sessions and devices

A session list without tokens, revocation by `id`, and ending all of a person's sessions, directly on the project's `session` table (Better Auth).

The `impersonatedBy` column is needed only with the `admin` plugin: if the table does not have it, there are no «sign in as» sessions either, and everything else works the same. With the plugin, the column key
must be named exactly this, otherwise the package will not see «sign in as» sessions.

```ts
// server/utils/sessions.ts
import { createSessions } from '@mttzzz/nuxt-stack/sessions'

import { pods } from './live-pods.ts' // bridge between pods, docs/live.md

export const sessions = createSessions({
  db,
  table: schema.sessions,
  /* The rows are already deleted, `sessions` is `{ id, token, userId }`. Code 4000: the client comes back in 0.5–1 s, and the upgrade will not let a revoked
     session in. Not 4401: on it the client immediately re-reads the session, and the response that deletes the cookie can erase the new one set by that same request
     (sign-in with a device limit, password change, "return from «sign in as»"). The `user:` channel: after `banUser` and deletion the list is empty. */
  onEnded: async ({ userId, sessions }) => {
    await Promise.all(sessions.map(({ id }) => pods.close(`session:${id}`, { code: 4000 })))
    await pods.close(`user:${userId}`, { code: 4000 })
  },
})

// server/api/profile/sessions.get.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { sessions } from '../../utils/sessions'

export default defineAuthenticatedEventHandler((event) => sessions.list(event.context.user, event.context.session))

// server/api/profile/sessions/[id].delete.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { getRouterParam } from 'nuxt/server'

import { sessions } from '../../../utils/sessions'

export default defineAuthenticatedEventHandler((event) =>
  sessions.revoke(event.context.user, event.context.session, getRouterParam(event, 'id') ?? ''),
)

// server/utils/auth.ts — only sign-in and what is named are exposed: Better Auth endpoints return other devices' tokens and end their sessions bypassing your rules
import { portal } from '@mttzzz/nuxt-stack/better-auth'

betterAuth({
  plugins: [portal({ open: ['/admin/impersonate-user', '/admin/stop-impersonating'] }), admin(…), emailOTP(…)],
  databaseHooks: {
    /* A ban from any endpoint. Here, not after `banUser`: by the time it responds it has already erased the rows, and `onEnded` would not name the sessions. */
    user: {
      update: {
        after: async (user) => {
          if (user.banned === true) await sessions.endUser(user.id)
        },
      },
    },
    /* Sign-out, ban and Better Auth's own endpoints delete rows without `onEnded`: this hook closes their sockets. */
    session: {
      delete: {
        after: async ({ id }) => {
          await pods.close(`session:${id}`, { code: 4000 })
        },
      },
    },
  },
})
```

| Method                        | When                                      | What it ends                                                                |
| ----------------------------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| `list(user, current)`         | sessions screen                           | — ; active rows without `token`, all of the project's columns and `current` |
| `revoke(user, current, id)`   | «Завершить»                               | one of your own; someone else's `id` — 404                                  |
| `revokeOthers(user, current)` | «Sign out on other devices»               | everything in the list except `current`                                     |
| `endUser(userId)`             | ban, deletion                             | their own sessions, «sign in as them» sessions and those they opened        |
| `endImpersonated(userId)`     | the new role has no right to «sign in as» | only the «sign in as» sessions they opened                                  |
| `evictOldest(userId, keep)`   | device limit                              | their oldest own sessions beyond `keep`                                     |

- `current` is `event.context.session` as is. `revoke` and `revokeOthers` check its row against the database: an already ended session that the wrapper
  read from the cookie cache gets 401, as with Better Auth's own endpoints.
- Call `endImpersonated` after **every** write of a role that has no right to «sign in as», not only when the role has changed: if it failed, the second
  request no longer changes the role, and the sign-in would live until its expiry. Socket channels depend on the role — after any write of it, close `user:<userId>`.
- `onEnded` in `endUser` and `endImpersonated` is called even with an empty list: the cascade has already removed the rows, or
  only the role has changed while the socket sits in the previous channels. So always close the `user:<userId>` channel, not only according to the list.
- `live.close` acts only on its own pod: without the bridge (`createLiveBridge`, [docs/live.md](live.md)) a socket on a neighboring pod stays open and
  keeps receiving frames. With a single pod, call `live.close` directly.
- `auth.api.banUser` ends the person's sessions itself, but not the «sign in as» sessions they opened under other people's names. `endUser` in the `user.update.after` hook covers
  both those and bans made through `/admin/update-user`; after deleting a person, call it yourself.
- `revoke` and `revokeOthers` of one's own session end **all** «sign in as» sessions opened by this person, on all devices: Better Auth does not store which session
  a sign-in was opened from — only the browser cookie knows that. `evictOldest` does not touch them, nor the «sign in as» sessions under the person themselves.
- **Under «sign in as», the person's private data is read-only:** `revoke` and `revokeOthers` respond with 403. The name and photo endpoints need
  `assertOwnVisit(event.context.session)` from `/sessions` as their first line, and disable the buttons under someone else's sign-in.
- An administrator's «sign in as» sessions are not visible to the person and are not revoked by them; `showImpersonated: true` shows them (`impersonatedBy` is not empty) and
  lets them be revoked.
- The package deletes rows with its own query, bypassing Better Auth's `databaseHooks.session.delete`, and vice versa: sign-out and Better Auth endpoints do not call `onEnded`.
  So both are needed: `onEnded` and the hook.
- If `onEnded` throws, the error reaches the caller, but the rows are already deleted.
- **Cookie cache** (`session.cookieCache`): a revoked session is read from the cookie until `maxAge` (5 minutes by default) — `get-session` and everything built on it
  do not query the database; only Better Auth's own sensitive endpoints and `disableCookieCache` read it. A tab that received the revocation frame must
  call `signOut()`: it erases the cookie. If you are not willing to wait, set `cookieCache: { enabled: false }`.
- **Cookie cache and the socket**: an upgrade through the cache lets in even a revoked session, and an open socket no longer re-reads it — it lives with no time limit. With
  the cache enabled, `authorize` must check the session row in the database:

  ```ts
  authorize: async ({ user, session }) => {
    const [row] = await db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.id, session.id))
    return row !== undefined && { channels: ['all', `user:${user.id}`, `session:${session.id}`] }
  }
  ```

  The role and permissions in the cache are also the old ones: choose channels that depend on them according to the database.

- **`secondaryStorage`**: a session from it lives until its expiry (7 days by default), deleting the row does not end it. With sessions in it, `/sessions` is not
  suitable; for rate limit counters `rateLimit.customStorage` is enough.
- Tabs of the previous build still call `/revoke-other-sessions`, and the Better Auth client does not throw on a refusal, so the old code will show success on a 404. If the page
  moves to `revokeOthers` in this same release, name the endpoint in `open` for one release — the constant `REVOKE_OTHER_SESSIONS_PATH`. If there is «sign in as», do not
  postpone closing the endpoint: from it, this endpoint ends the person's device sessions bypassing `assertOwnVisit`.
- Without [`portal()`](sign-in.md#what-responds-to-the-outside--portal), you must close the endpoints yourself with a list: `disabledPaths: [...CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH]`.
  `CLOSED_AUTH_PATHS` holds other devices' tokens, `/update-user` and all of `/admin/*` except «sign in as» and exiting it; it will not close an endpoint of a new version.
- The limit is enforced from a hook: `databaseHooks: { session: { create: { after: (s) => sessions.evictOldest(s.userId, 3) } } }`.

## Device from User-Agent — `/sessions/device`

```ts
import { describeDevice } from '@mttzzz/nuxt-stack/sessions/device'

describeDevice(row.userAgent, row.platformVersion) // { browser: 'Chrome 120', os: 'Windows 11', kind: 'desktop' }
```

No dependencies, works on the server and in the browser. What it did not recognize is `null`, `kind` is `desktop`, `mobile`, `tablet` or `unknown`; texts and icons are yours.

- Windows, macOS and Android versions in the string itself are frozen. Without `platformVersion` you get `Windows`, `macOS`, `Android` with no number.
- `platformVersion` is the `Sec-CH-UA-Platform-Version` header of the request that created the session, as is: save it in your own column in
  `databaseHooks.session.create.before`. Chromium sends it after a response with `Accept-CH` — the package sets this header; it does not set `Critical-CH`.
