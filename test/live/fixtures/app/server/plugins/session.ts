import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { fixtureState, userOf } from '../utils/session.ts'

/* Вместо Better Auth: пользователь — из cookie `user`. */
export default defineSessionPlugin({
  async read(headers) {
    fixtureState.reads += 1
    const id = userOf(headers)
    /* Долгое чтение — чтобы застать сокет в CONNECTING. */
    if (id?.startsWith('slow')) await new Promise((resolve) => setTimeout(resolve, 1000))
    const response =
      id === undefined || fixtureState.refused.has(id)
        ? null
        : { user: { id, permissions: [] }, session: { id: `session-${id}`, token: `token-${id}` } }
    return { headers: new Headers(), response }
  },
})
