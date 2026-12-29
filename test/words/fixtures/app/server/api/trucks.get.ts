import { parseListQuery } from '@mttzzz/nuxt-stack/lists'
import { defineHandler, getQuery } from 'nitro/h3'

export default defineHandler((event) => {
  const { cursor, state, ready } = getQuery(event)
  if (state !== undefined) return { data: [], nextCursor: null, totalItems: 0 }
  /* Refuses, as the package does: a list has at most 200 rows on a page. */
  if (ready !== undefined)
    parseListQuery({ limit: '999' }, { sort: { name: true }, defaultSort: { sortBy: 'name', sortOrder: 'asc' } })
  const from = cursor === undefined ? 1 : 51
  return {
    data: Array.from({ length: 50 }, (_, index) => ({ id: from + index, name: `Truck ${String(from + index)}` })),
    nextCursor: cursor === undefined ? 'next' : null,
    ...(cursor === undefined && { totalItems: 12_363 }),
  }
})
