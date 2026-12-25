import { definePlugin } from 'nitro'
import { useServerHooks } from 'nuxt/server'

import { renders } from '../utils/renders'

/* Кто и каким запросом рисовал страницы. */
export default definePlugin(() => {
  useServerHooks().hook('render:route', (_route, { event }) => {
    renders.push({ url: event.url.href, headers: Object.fromEntries(event.req.headers) })
  })
})
