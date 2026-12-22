import { defineMiddleware } from 'nitro'

/* Отказ раньше ручки: хуков сокета в таком ответе нет. */
export default defineMiddleware((event) => {
  if (event.url.searchParams.has('closed')) return new Response('закрыто', { status: 403 })
})
