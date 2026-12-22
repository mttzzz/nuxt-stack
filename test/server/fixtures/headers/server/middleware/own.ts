import { defineHandler } from 'nitro'

export default defineHandler((event) => {
  if (event.url.pathname === '/api/middleware') event.res.headers.set('referrer-policy', 'same-origin')
})
