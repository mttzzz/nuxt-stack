import { defineHandler, getCookie } from 'nitro/h3'

export default defineHandler((event) => {
  const id = getCookie(event, 'session')
  return id === undefined ? null : { session: { id }, user: { id } }
})
