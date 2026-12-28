import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { stand } from '../utils/stand'

export default defineAuthenticatedEventHandler(({ context, req, res }) => {
  if (req.headers.has('x-realtime-join')) {
    const pass = stand.joins.shift()
    return new Response(null, { status: 204, headers: pass === undefined ? {} : { 'x-realtime-join': pass } })
  }
  if (stand.channel) res.headers.set('x-realtime-channel', stand.channel)
  return { whose: context.user.id, rows: stand.rows }
})
