import { defineHandler, getRouterParam } from 'nitro/h3'

import { stand, userOf } from '../../utils/stand'

export default defineHandler(async (event) => {
  const name = getRouterParam(event, 'name') ?? ''
  const { headers } = event.req
  stand.reads.push({
    name,
    user: userOf(headers) ?? '',
    isCaused: headers.has('x-realtime-read'),
    cache: headers.get('cache-control'),
  })
  const version = stand.reads.length
  const ms = stand.delays[name]
  if (ms) await new Promise((resolve) => setTimeout(resolve, ms))
  return { version }
})
