import { defineHandler, HTTPError } from 'nitro/h3'

/* Without it an unknown API address would be answered by the app page with status 200. */
export default defineHandler(() => {
  throw new HTTPError({ status: 404 })
})
