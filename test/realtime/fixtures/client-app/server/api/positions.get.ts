import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import realtime from '../realtime'

export default defineAuthenticatedEventHandler((event) => realtime.positions(event.context))
