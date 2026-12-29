import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { getRouterParam } from 'nitro/h3'

import realtime from '../../../realtime'
import { stand } from '../../../utils/stand'

/** The right is the portal's: a turn named after a person is his alone. */
export default defineAuthenticatedEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { user } = event.context
  stand.passes += 1
  if (id.startsWith('of-') && id !== `of-${user.id}`) return {}
  return await realtime.streamPass(user.id, id)
})
