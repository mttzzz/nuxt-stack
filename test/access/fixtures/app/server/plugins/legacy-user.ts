import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'

/* Забытый старый плагин: кладёт пользователя в контекст сам, до обёрток. */
export default definePlugin(({ hooks }) => {
  hooks.hook('request', (event) => {
    const id = event.req.headers.get('x-legacy-user')
    if (id) Object.assign((event as H3Event).context, { user: { id, permissions: ['viewReports'] } })
  })
})
