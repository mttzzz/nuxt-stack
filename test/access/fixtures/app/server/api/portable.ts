import { protect } from '@mttzzz/nuxt-stack/access/server'
import { defineHandler, readBody } from 'nuxt/server'

import { viewReports } from '~~/shared/utils/abilities/reports'

/* The project's own wrapper on the `nuxt/server` event: for a request with a body, `event.req` in it is a Proxy. */
export default defineHandler(async (event) => {
  const { context } = await protect(event, viewReports)
  return { viewer: context.user.name, body: event.req.method === 'POST' ? await readBody(event) : null }
})
