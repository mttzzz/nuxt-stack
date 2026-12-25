import { defineHandler, getRouterParam } from 'nuxt/server'

import { bookOf } from '../../utils/orders'

export default defineHandler((event) => {
  bookOf(event).removed.add(Number(getRouterParam(event, 'id')))
  return { ok: true }
})
