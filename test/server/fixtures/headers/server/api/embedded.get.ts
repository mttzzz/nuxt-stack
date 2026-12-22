import { defineHandler } from 'nitro'

export default defineHandler((event) => {
  event.res.headers.set('content-security-policy', "default-src 'self'; frame-ancestors https://client.example.com")
  return 'embedded'
})
