import { createAppError } from '@mttzzz/nuxt-stack/errors/server'
import { defineHandler, getQuery } from 'nitro/h3'

export default defineHandler((event) => {
  const { cursor, state, ready } = getQuery(event)
  if (state !== undefined) return { data: [], nextCursor: null, totalItems: 0 }
  if (ready !== undefined)
    throw createAppError({ statusCode: 400, message: 'nobody reads this', code: 'INVALID_QUERY' })
  const from = cursor === undefined ? 1 : 51
  return {
    data: Array.from({ length: 50 }, (_, index) => ({ id: from + index, name: `Truck ${String(from + index)}` })),
    nextCursor: cursor === undefined ? 'next' : null,
    ...(cursor === undefined && { totalItems: 12_363 }),
  }
})
