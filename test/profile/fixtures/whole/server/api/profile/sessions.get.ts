import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { sessions } from '../../utils/sessions'

export default defineAuthenticatedEventHandler((event) => sessions.list(event.context.user, event.context.session))
