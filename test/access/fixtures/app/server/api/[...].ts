import { defineHandler, HTTPError } from 'nitro/h3'

/* Без неё на неизвестный адрес API ответила бы страница приложения со статусом 200. */
export default defineHandler(() => {
  throw new HTTPError({ status: 404 })
})
