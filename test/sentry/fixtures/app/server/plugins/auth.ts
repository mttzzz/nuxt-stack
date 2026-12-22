import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'

/* Как у потребителей: пользователя находит хук `request` проекта. */
export default definePlugin(({ hooks }) => {
  hooks.hook('request', async (event) => {
    await Promise.resolve()
    const id = event.req.headers.get('x-user')
    if (id) (event as H3Event).context.user = { id, email: `${id}@example.com`, name: 'Имя' }
  })
})
