import { defineHandler, getCookie, HTTPError } from 'nitro/h3'

export default defineHandler((event) => {
  if (getCookie(event, 'session') === 'manager@example.com')
    throw new HTTPError({ status: 403, message: 'Нет доступа' })
  return { city: 'Минск' }
})
