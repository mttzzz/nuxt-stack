import { defineHandler, HTTPError } from 'nitro/h3'

/* The protected `[id].get.ts` is next to it: it is the one that answers the short address. */
export default defineHandler(() => {
  throw new HTTPError({ status: 404 })
})
