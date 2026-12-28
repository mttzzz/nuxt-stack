import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { sessionOf } from '../utils/stand'

/* Instead of Better Auth: the person comes from the `user` cookie. */
export default defineSessionPlugin({
  async read(headers) {
    return { headers: new Headers(), response: sessionOf(headers) }
  },
})
