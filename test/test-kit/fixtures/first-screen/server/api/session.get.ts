import { defineHandler } from 'nuxt/server'

export default defineHandler(
  (event) => /client=(?<client>\w+)/u.exec(event.req.headers.get('cookie') ?? '')?.groups ?? {},
)
