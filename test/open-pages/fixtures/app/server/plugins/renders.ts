import { definePlugin } from 'nitro'
import { useServerHooks } from 'nuxt/server'

import { renders } from '../utils/renders'

/* Who rendered pages, and with what request. */
export default definePlugin(() => {
  useServerHooks().hook('render:route', (_route, { event }) => {
    renders.push({ url: event.url.href, headers: Object.fromEntries(event.req.headers) })
  })
})
