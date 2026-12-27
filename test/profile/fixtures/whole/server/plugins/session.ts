import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { auth } from '../utils/auth'

export default defineSessionPlugin({
  async read(headers) {
    const { response, headers: renewed } = await auth.api.getSession({ headers, returnHeaders: true })
    if (!response) return { headers: renewed, response }
    /* The administrator answers for the team (server/voice.ts). */
    const permissions = response.user.role === 'admin' ? ['answer'] : []
    return { headers: renewed, response: { ...response, user: { ...response.user, permissions } } }
  },
})
