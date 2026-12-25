import { defineHandler } from 'nuxt/server'

export default defineHandler((event) => {
  const client = event.url.searchParams.get('client') ?? ''
  return new Response(null, {
    status: 302,
    headers: { location: `/orders/${client}`, 'set-cookie': `client=${client}; Path=/` },
  })
})
