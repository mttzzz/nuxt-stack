/* The reads caused by marks wait for their turn before anything else is done for them, see `../slots.ts`. */

import { defineMiddleware } from 'nitro/h3'

import { isDear, keyOf } from '../pace.ts'
import { REREAD_HEADER } from '../protocol.ts'
import { holdPlace, slotsOf } from '../slots.ts'

/* Nobody reads this answer. */
const GONE = 499

export default defineMiddleware(async (event, next) => {
  if (!event.req.headers.has(REREAD_HEADER)) return next()
  const slots = slotsOf(isDear(keyOf(event.url)))
  if (!(await slots.take(event.req.signal))) return new Response(null, { status: GONE })
  const giveBack = holdPlace(event, slots)
  try {
    return await next()
  } finally {
    giveBack()
  }
})
