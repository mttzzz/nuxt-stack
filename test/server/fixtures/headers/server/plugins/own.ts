import { definePlugin } from 'nitro'

/* Оба способа плагина: перезаписать и «поставить, если ещё нет». */
export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook('response', ({ headers }, event) => {
    if (!event.req.url.endsWith('/api/plugin')) return
    headers.set('referrer-policy', 'unsafe-url')
    if (!headers.has('strict-transport-security')) headers.set('strict-transport-security', 'max-age=1')
  })
})
