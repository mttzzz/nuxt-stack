import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import realtime from '../realtime'

/* The first read of a page: where the circles stand, and only then the data. */
export default defineAuthenticatedEventHandler(async (event) => {
  const positions = await realtime.positions(event.context)
  return { user: event.context.user.id, positions }
})
