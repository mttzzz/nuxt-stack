import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'

/* A forgotten old plugin: puts the user into the context itself, before the wrappers. */
export default definePlugin(({ hooks }) => {
  hooks.hook('request', (event) => {
    const id = event.req.headers.get('x-legacy-user')
    if (id) Object.assign((event as H3Event).context, { user: { id, permissions: ['viewReports'] } })
  })
})
