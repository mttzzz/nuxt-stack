/* The test page code: a real Better Auth client and the package, built as in an app. Settings are in the page query:
   `client`: the project's client settings;
   `late`: the client is created after the `fetch` wrappers, not at module load;
   `first`: what the client was asked before the app read the session: `sign-in` or `query`. */
import { createAuthClient } from 'better-auth/vue'
import { shallowRef, watch } from 'vue'

import { provideAccess, type SessionStore, waitForSession, watchSession } from '../../../src/access/client/index.ts'

const query = new URLSearchParams(location.search)
const handlers = { unavailable() {}, ended() {} }

const unread: SessionStore = {
  data: null,
  error: null,
  isPending: true,
  isRefetching: false,
  refetch: () => Promise.resolve(),
}
if (query.has('late')) {
  provideAccess({ session: shallowRef(unread), abilities: {} })
  watchSession(handlers)
}
const client = createAuthClient(JSON.parse(query.get('client') ?? '{}'))
if (query.get('first') === 'sign-in') {
  /* Without the signal: it would make the store read the session once more. */
  await client.signIn.email({ email: 'user@example.com', password: 'password' }, { disableSignal: true })
}
if (query.get('first') === 'query') await client.getSession({ query: { disableCookieCache: true } })

const session = client.useSession()
provideAccess({ session, abilities: {} })
if (!query.has('late')) watchSession(handlers)

/* Failures the store has seen: the tab uses them to decide whether to wait for the service. */
let failures = 0
watch(
  () => session.value.error,
  (error) => {
    if (error) failures += 1
  },
  { flush: 'sync' },
)

export const kit = {
  isAnswered: () => !session.value.isPending && !session.value.isRefetching,
  seen: () => ({ name: session.value.data?.user.name, failures }),
  refetch: () => session.value.refetch(),
  waitForSession: () => waitForSession({ required: true }),
}

Object.assign(window, { kit })
