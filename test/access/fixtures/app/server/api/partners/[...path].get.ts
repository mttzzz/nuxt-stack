import { defineHandler, HTTPError } from 'nitro/h3'

/* Рядом закрытая `[id].get.ts`: на короткий адрес отвечает она. */
export default defineHandler(() => {
  throw new HTTPError({ status: 404 })
})
