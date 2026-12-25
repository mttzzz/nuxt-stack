import { defineHandler } from 'nitro'

import { policy } from '#nuxt-stack/search'

export default defineHandler((event) => {
  event.res.headers.set('content-type', 'text/plain; charset=utf-8')
  return policy.robots
})
