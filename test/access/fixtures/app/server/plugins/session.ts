import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { auth } from '../utils/auth'

export default defineSessionPlugin({
  read: (headers) => auth.api.getSession({ headers, returnHeaders: true }),
  isBanned: (user) => user.banned,
})
