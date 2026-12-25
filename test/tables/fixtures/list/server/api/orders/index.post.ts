import { defineHandler } from 'nuxt/server'

import { bookOf, newOrder } from '../../utils/orders'

export default defineHandler((event) => {
  const book = bookOf(event)
  const order = newOrder(book)
  book.added.unshift(order)
  return order
})
