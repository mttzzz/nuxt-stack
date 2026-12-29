import { defineHandler } from 'nitro/h3'

import { sessionOf } from '../utils/session'

/* The cookie of whoever is nobody is taken away: after the right is back he still has to come with the former one. */
export default defineHandler(async ({ req, res, url }) => {
  if (url.pathname !== '/api/rights' || (await sessionOf(req.headers))) return
  res.errHeaders.append('set-cookie', 'user=; Max-Age=0; Path=/')
})
