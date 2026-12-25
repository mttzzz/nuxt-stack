import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { getRouterParam, readBody } from 'nuxt/server'

import { uploads } from '../../../utils/uploads'

export default defineAuthenticatedEventHandler(async (event) =>
  uploads.issue(event, 'deal', { target: getRouterParam(event, 'id')!, file: await readBody(event) }),
)
