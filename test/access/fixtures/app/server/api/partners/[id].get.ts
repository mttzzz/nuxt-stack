import { authorize, defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { getRouterParam } from 'nuxt/server'

import { editPartner } from '~~/shared/utils/abilities/partners'

export default defineAuthenticatedEventHandler((event) => {
  const id = getRouterParam(event, 'id', { decode: true })!
  authorize(event, editPartner, id)
  return { id }
})
