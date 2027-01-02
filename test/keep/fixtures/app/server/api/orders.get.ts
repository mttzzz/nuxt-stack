import { defineHandler, getQuery } from 'nitro/h3'

/* Portions of fifty, by the cursor. */
export default defineHandler((event) => {
  const { cursor, limit } = getQuery(event)
  const from = Number(cursor ?? 0)
  const to = from + Number(limit ?? 50)
  return {
    data: Array.from({ length: Math.min(to, 3000) - from }, (_, index) => ({
      id: from + index,
      title: `Заказ ${from + index}`,
    })),
    nextCursor: to < 3000 ? String(to) : null,
    totalItems: 3000,
  }
})
