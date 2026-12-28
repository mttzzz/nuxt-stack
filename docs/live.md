# Live connection

**This part goes away once the portals have moved to [live data](realtime.md); start a new portal with that.**

A WebSocket on which the server lets only logged-in users onto their channels, and which the browser keeps open by itself: ping, reconnect, tab freeze,
return via the browser's "Back" button. Requires `crossws`, `stack.server.websocket` and the session plugin (`defineSessionPlugin`).

```ts
// nuxt.config.ts
stack: { server: { websocket: { path: '/api/ws', maxFrameBytes: 1024, backpressureLimitBytes: 262_144 } } }

// server/utils/live.ts — both endpoints and jobs take `send` and `close` from here
import { defineLiveSocket } from '@mttzzz/nuxt-stack/live'

export const live = defineLiveSocket({
  authorize: ({ user, session }) => ({
    channels: ['all', `user:${user.id}`, `session:${session.id}`],
  }),
  onOpen: (peer) => peer.send(JSON.stringify({ type: 'hello' })),
})

// server/api/ws.ts
import { live } from '../utils/live.ts'

export default live.handler

// app/app.vue
import { useLiveSocket } from '@mttzzz/nuxt-stack/live/client'

const session = authClient.useSession()
const queryClient = useQueryClient()

useLiveSocket({
  enabled: () => Boolean(session.value.data),
  /* A different session means a different address: the new one connects immediately. */
  query: () => ({ session: session.value.data?.session.id ?? '' }),
  onMessage: (data) => apply(JSON.parse(data)),
  /* The session too: in a neighboring window they «вернулись из входа как», and this window has already connected with the new cookie, without `onRefused`. */
  onReconnect: () => {
    void session.value.refetch()
    void queryClient.invalidateQueries()
  },
  onRefused: () => session.value.refetch(),
})

// where something changed and where a session was revoked — both act only on this pod; with several pods, use the bridge below
live.send('all', JSON.stringify({ type: 'data', model: 'Order' }))
live.close(`session:${sessionId}`, { code: 4000 })
```

- `authorize` receives `{ request, user, session }` and returns channels and its own socket data, or `false`. A "log in as" (impersonation) tab sits in
  the other person's channel, so without the session channel you cannot reach it.
- A refusal arrives as an HTTP response before 101: 503 — the session could not be read or the pod is full, 401 — guest, 403 — no permission or a foreign `Origin`, 429 —
  too many connections for one person. The browser does not see the status, so the client calls `onRefused`, and the cycle continues while `enabled` is true.
  `onRefused` also happens when the server is down: do not log out on it, only re-read the session.
- `Origin` is compared with `Host` by host only: TLS ends at the gateway. Without `Origin`, the session decides.
- **Close a revoked session with code 4000**, not 4401: on 4401 the client immediately re-reads the session with the old cookie, and the response that deletes it
  may arrive after the response that set a new one (login, password change, returning from "log in as" (impersonation)) — the person gets thrown out. On 4000 the client
  comes back in 0.5–1 s with whatever cookie exists by then, and the upgrade decides.
- Codes 4401 and 4403 mean "don't rush": the client calls `onRefused` and knocks on the same address once every 30–60 s while `enabled` is true — this way the tab
  learns about a logout even if the re-read did not get through. Any other code means a reconnect with the usual pauses. What forbids the socket is not the code but
  `authorize`.
- Put into `query` what changes together with the session: after returning from "log in as" (impersonation) and after a password change with `revokeOtherSessions` the tab already has a different
  session, and the new address connects immediately.
- `send` takes a ready string. The socket's own `send` and `close` act only on their own process. With several pods, use the
  `/live/redis` bridge (requires `ioredis`); without it a revoked session on a neighboring pod stays connected:

  ```ts
  // server/utils/live-pods.ts
  import { createLiveBridge } from '@mttzzz/nuxt-stack/live/redis'

  import { live } from './live.ts'

  export const pods = createLiveBridge(live, { redis: { host, port, db }, topic: 'my-app:live' })

  // everywhere instead of `live.send` and `live.close`
  await pods.send('all', JSON.stringify({ type: 'data', model: 'Order' }))
  await pods.close(`session:${sessionId}`, { code: 4000 })
  ```

  - The pod's own sockets get the frame and are closed immediately, the neighboring ones through Redis Pub/Sub. The call does not throw: what was not sent is logged, and when
    the connection returns, the neighboring pods close all their sockets.
  - Pub/Sub stores nothing. So after every subscribe (pod start, master change, a silently dead connection — a ping once every
    30 s finds it) the pod closes all its sockets with code 4000: they go through the check again, and `onReconnect` re-reads the screen. Without `onReconnect`
    what was missed stays missed.
  - `where` cannot be passed through Redis: address sockets by channel, for example `session:<id>`.
  - `redis` is `ioredis` options, as for `createRedisClient`; the bridge's clients are closed by your `closeRedisClients` step. `topic` must be unique to each
    application, the package appends the database number itself.
  - The order of frames from different pods is not guaranteed. The bridge does not carry versions or project models: if you need them, write your own bridge.

- **Better Auth cookie cache** (`session.cookieCache`): an upgrade based on the cache also lets a revoked session in, and an open socket no longer
  re-reads it. With the cache enabled, `authorize` must check the session row in the database (and the permissions the channels depend on must also come from the database):

  ```ts
  authorize: async ({ user, session }) => {
    const [row] = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, session.id))
    return row !== undefined && { channels: ['all', `user:${user.id}`, `session:${session.id}`] }
  }
  ```

- Until `onOpen` has finished, `send` frames to this socket wait (64, further ones go immediately), while `peer.send` bypasses the queue: this way the first frame
  stays first. If `onOpen` fails, the queue is still sent.
- `onMessage(peer, text)` receives `ping` too — after the package has replied `pong`. Frames beyond a burst of 10 plus one per second
  are dropped.
- Limits: 500 connections per process and 20 per person, `limits: { pod, user }`. A slot is taken from the start of the upgrade, so a wave of reconnects
  does not reach the database.
- **Treat the first thing received from the server as the starting point, not as news.** A bus that on the first version check marks everything "just in case"
  makes every page read the data twice: a mark in the middle of the first load causes a refetch.
- A frame that carries the row itself (`setQueryData`) or marks a query with `refetchType: 'none'` is lost in the middle of the first load: that load's response was assembled
  before the change. Repeat the read: `invalidateQueries({ queryKey, fetchStatus: 'fetching' }, { cancelRefetch: false })`. The package repeats an ordinary mark
  itself.
- `onReconnect` — the frames for the gap are lost, re-read. It is called before the first frame of the new connection; it stays silent only if
  the very first attempt succeeded.
- Ping once every 30 s, the reply is awaited for 10 s (any frame counts as a reply). The pause between attempts is from 1 to 30 s with jitter, and starts growing anew only
  after a connection that lasted 30 s.
- `path` must be the same as in `stack.server.websocket`, `/api/ws` by default; with `app.baseURL`, set it with the prefix. Address parameters are
  `query`: if they change, a new connection. The socket closes together with the component that called the composable.
- In Playwright tests headless Chromium does not send `freeze` and `resume`: dispatch the events yourself. Back/forward cache exists only with
  `channel: 'chromium'` and without `--disable-back-forward-cache`. Playwright does not report the closing of the socket of a page that was navigated away from.
