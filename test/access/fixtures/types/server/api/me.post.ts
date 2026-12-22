import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

export default defineAuthenticatedEventHandler((event) => {
  event.waitUntil(Promise.resolve())
  return { id: event.context.user.id, links: event.context.user.adminFor }
})
