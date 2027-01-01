import { defineHandler } from 'nitro/h3'

export default defineHandler(() => ({
  data: Array.from({ length: 20 }, (_, index) => ({ id: index + 1, title: `Заказ ${String(index + 1)}` })),
  totalItems: 20,
  nextCursor: null,
}))
