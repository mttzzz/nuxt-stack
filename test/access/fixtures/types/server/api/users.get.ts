import { defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { viewUsers } from '~~/shared/utils/abilities/users'

export default defineProtectedEventHandler(viewUsers, async (event) => ({
  viewer: event.context.user.name,
  token: event.context.session.token,
  createdAt: new Date(0),
}))
