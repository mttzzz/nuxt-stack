import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'
import { sessionsTogether } from '@mttzzz/nuxt-stack/better-auth'

import { auth } from '../utils/auth'

export default defineSessionPlugin({
  read: (headers) => auth.api.getSession({ headers, returnHeaders: true }),
  readMany: sessionsTogether(auth),
})
