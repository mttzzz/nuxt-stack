import { defineHandler } from 'nuxt/server'

export default defineHandler((event) => {
  event.res.headers.set('cache-control', 'private, max-age=60')
  return { ok: true }
})
