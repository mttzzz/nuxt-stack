import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { fixtureState, userOf } from '../utils/session.ts'

/* Instead of Better Auth: the user comes from the `user` cookie. */
export default defineSessionPlugin({
  async read(headers) {
    fixtureState.reads += 1
    const id = userOf(headers)
    /* A long read, so that the socket is caught in CONNECTING. */
    if (id?.startsWith('slow')) await new Promise((resolve) => setTimeout(resolve, 1000))
    const response =
      id === undefined || fixtureState.refused.has(id)
        ? null
        : { user: { id, permissions: [] }, session: { id: `session-${id}`, token: `token-${id}` } }
    return { headers: new Headers(), response }
  },
})
