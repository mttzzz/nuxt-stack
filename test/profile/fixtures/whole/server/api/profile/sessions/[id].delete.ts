import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { getRouterParam } from 'nuxt/server'

import { sessions } from '../../../utils/sessions'

export default defineAuthenticatedEventHandler((event) =>
  sessions.revoke(event.context.user, event.context.session, getRouterParam(event, 'id') ?? ''),
)
