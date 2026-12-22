import { protect } from '@mttzzz/nuxt-stack/access/server'
import { defineHandler, readBody } from 'nuxt/server'

import { viewReports } from '~~/shared/utils/abilities/reports'

/* Своя обёртка проекта на событии `nuxt/server`: у запроса с телом `event.req` в нём — Proxy. */
export default defineHandler(async (event) => {
  const { context } = await protect(event, viewReports)
  return { viewer: context.user.name, body: event.req.method === 'POST' ? await readBody(event) : null }
})
