import { defineHandler, getQuery, HTTPError } from 'nitro/h3'

import { count } from '../utils/hits'

export default defineHandler((event) => {
  count(String(getQuery(event).key))
  throw new HTTPError({ status: 503 })
})
