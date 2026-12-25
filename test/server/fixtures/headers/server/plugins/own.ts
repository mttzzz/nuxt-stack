import { definePlugin } from 'nitro'

/* Both ways a plugin does it: overwrite, and "set if not there yet". */
export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook('response', ({ headers }, event) => {
    if (!event.req.url.endsWith('/api/plugin')) return
    headers.set('referrer-policy', 'unsafe-url')
    if (!headers.has('strict-transport-security')) headers.set('strict-transport-security', 'max-age=1')
  })
})
