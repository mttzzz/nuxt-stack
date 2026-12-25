import { defineHandler } from 'nitro'

export default defineHandler((event) => {
  event.res.headers.set('referrer-policy', 'origin')
  event.res.headers.set('content-security-policy', "default-src 'self'")
  event.res.headers.set('x-powered-by', 'my-app')
  event.res.headers.set('x-robots-tag', 'noarchive')
  return { ok: true }
})
