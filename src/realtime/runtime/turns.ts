/* The reads caused by marks wait for their turn before anything else is done for them, see `../slots.ts`. And here it is seen what live queries
   cost the portal and what they get, by their routes. */

import { defineMiddleware, type H3Event } from 'nitro/h3'

import realtime from '#nuxt-stack/realtime/project'

import { countRun, metered } from '../meter.ts'
import { isDear, keyOf } from '../pace.ts'
import { REREAD_HEADER, STATE_HEADER } from '../protocol.ts'
import { holdPlace, slotsOf } from '../slots.ts'
import { count } from '../stats.ts'
import type { LabelsOf } from '../sums.ts'

/* Nobody reads this answer. */
const GONE = 499

/** A click or the first read of a live query: nothing holds it, and only its answer is counted. */
function countAnswer({ context, res }: H3Event): LabelsOf<'reads'>[1] {
  const { realtimeAnswer: answer } = context
  if (!answer) {
    count('answers', 1, res.status === 304 ? 'same' : 'whole')
    return res.status === 304 ? 'same' : 'unknown'
  }
  count('answers', 1, answer.how)
  count('answer_length', answer.sent, 'sent')
  count('answer_length', answer.length - answer.sent, 'spared')
  return answer.how === 'same' ? 'same' : answer.isChanged ? 'new' : 'unknown'
}

export default defineMiddleware(async (event, next) => {
  const { headers, signal } = event.req
  if (!headers.has(REREAD_HEADER)) {
    if (!headers.has(STATE_HEADER)) return next()
    const answer = await next()
    countAnswer(event)
    return answer
  }
  const cameAt = performance.now()
  /* The change was told as soon as it was committed, by whichever pod: this one may still hold the old row. Before the line and not after it:
     whatever comes later sends a mark of its own. */
  await realtime.caughtUp()
  const slots = slotsOf(isDear(keyOf(event.url)))
  if (!(await slots.take(signal, cameAt))) {
    count('answers', 1, 'gone')
    return new Response(null, { status: GONE })
  }
  const giveBack = holdPlace(event, slots)
  /* As it is declared, `/api/claims/:id`. */
  const route = event.context.matchedRoute?.route ?? 'other'
  let brought: LabelsOf<'reads'>[1] = 'unknown'
  try {
    return await metered(
      async () => {
        const answer = await next()
        brought = countAnswer(event)
        return answer
      },
      (cost) => {
        /* The run that answers many has taken a place of its own, and counts itself. */
        if (giveBack()) countRun(route)(cost)
      },
    )
  } finally {
    count('reads', 1, route, brought)
  }
})
