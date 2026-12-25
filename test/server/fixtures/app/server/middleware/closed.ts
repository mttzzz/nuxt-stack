import { defineMiddleware } from 'nitro'

/* A rejection before the endpoint: such a response has no socket hooks. */
export default defineMiddleware((event) => {
  if (event.url.searchParams.has('closed')) return new Response('закрыто', { status: 403 })
})
