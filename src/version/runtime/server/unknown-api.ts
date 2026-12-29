import { defineHandler } from 'nitro'

import { createAppError } from '../../../errors/server.ts'
import { say } from '../../../words/errors/index.ts'

/* Without this endpoint the renderer answers an unknown path: an old tab gets HTML with code 200 instead of
   data, and someone else's webhook with a typo in the address gets "success". `defineHandler` from `nitro`:
   the `nuxt/server` wrapper buffers the body, and an upload of any size can arrive here. */
export default defineHandler(() => {
  throw createAppError({
    statusCode: 404,
    /* Two readers: a user with an old tab and a programmer of an external system who got the address wrong. */
    message: say.refusals.ROUTE_NOT_FOUND,
    code: 'ROUTE_NOT_FOUND',
  })
})
