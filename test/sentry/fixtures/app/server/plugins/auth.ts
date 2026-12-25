import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'

/* The same as in consumer projects: the user is found by the project's `request` hook. */
export default definePlugin(({ hooks }) => {
  hooks.hook('request', async (event) => {
    await Promise.resolve()
    const id = event.req.headers.get('x-user')
    if (id) (event as H3Event).context.user = { id, email: `${id}@example.com`, name: 'Имя' }
  })
})
