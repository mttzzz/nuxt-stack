import type { StreamOptions } from '@mttzzz/nuxt-stack/realtime'
import { defineHandler, getRouterParam, readBody } from 'nitro/h3'

import realtime from '../../realtime'
import { stand } from '../../utils/stand'

/** The next frame of an answer; what is written is in the snapshot. */
export default defineHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { data, options } = (await readBody<{ data: { n?: number }; options?: StreamOptions }>(event))!
  const told = await realtime.stream(id, data, options)
  if (told.is === 'written' && data.n !== undefined) stand.turns[id] = { n: data.n, position: told.position }
  return told
})
