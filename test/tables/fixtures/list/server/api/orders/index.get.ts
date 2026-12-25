import { defineHandler, getQuery } from 'nuxt/server'

import { bookOf, type Order, ordersOf } from '../../utils/orders'

/* The `/lists` protocol in memory: the cursor is an offset, the total comes with the first page only. */
export default defineHandler((event) => {
  const query = getQuery<Record<string, string>>(event)
  const { search = '', status, client, cursor = '0', limit = '50' } = query
  const sortBy = (query.sortBy ?? 'createdAt') as keyof Order
  const direction = query.sortOrder === 'asc' ? 1 : -1
  const found = ordersOf(bookOf(event))
    .filter(
      (order) =>
        (!status || status.split(',').includes(order.status)) &&
        (!client || order.client === client) &&
        `${order.number} ${order.client}`.toLowerCase().includes(search.toLowerCase()),
    )
    .toSorted((a, b) => (a[sortBy] < b[sortBy] ? -direction : a[sortBy] > b[sortBy] ? direction : a.id - b.id))
  const [from, size] = [Number(cursor), Number(limit)]
  return {
    data: found.slice(from, from + size),
    nextCursor: from + size < found.length ? String(from + size) : null,
    ...(from === 0 && { totalItems: found.length }),
  }
})
