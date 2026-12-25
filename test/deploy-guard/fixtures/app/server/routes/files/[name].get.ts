import { defineHandler } from 'nuxt/server'

/* A custom route under the immutable prefix: this is how a project serves files of previous builds. */
export default defineHandler((event) =>
  event.url.pathname.endsWith('/font.woff2') ? new Response('font') : new Response('', { status: 404 }),
)
