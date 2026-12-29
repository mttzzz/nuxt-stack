import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { sessionOf, sessionsOf } from '../utils/session'

export default defineSessionPlugin({
  read: async (headers) => ({ headers: new Headers(), response: (await sessionOf(headers)) ?? null }),
  readMany: sessionsOf,
})
