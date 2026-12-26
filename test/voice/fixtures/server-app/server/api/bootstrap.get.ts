import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import voice from '../voice'

/* A project's first read: the menu has no request of its own at the start. */
export default defineAuthenticatedEventHandler((event) => voice.summary(event.context.user, event.context.session))
