/* The reads caused by marks wait for their turn before anything is done for them but to find out who asks, see `../slots.ts`. And here it is
   seen what live queries cost the portal and what they get, by their routes. */

import { defineMiddleware, type H3Event } from 'nitro/h3'

import realtime from '#nuxt-stack/realtime/project'

import { canReadTogether, forgetSession, requestSession } from '../../access/server/session.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { STATE_HEADER } from '../headers.ts'
import { countRun, metered } from '../meter.ts'
import { isDear, keyOf } from '../pace.ts'
import { REREAD_HEADER } from '../protocol.ts'
import { renewSession } from '../sessions.ts'
import { holdPlace, slotsOf } from '../slots.ts'
import { count } from '../stats.ts'
import type { LabelsOf } from '../sums.ts'

/* Nobody reads this answer. */
const GONE = 499
/* A handler that hangs would hold its place for ever, and three of them the live data of the pod. */
const HELD_MAX_MS = 30_000
/* A session read before the line is good for so long after it. */
const KNOWN_MS = 1_000

const logger = createLogger('realtime')

/** Routes whose handler has hung, and whether it does still: they go one at a time, as the dear ones do. */
const hung = new Map<string, boolean>()

const isSignedIn = async (event: H3Event): Promise<boolean> => (await requestSession(event)).status === 'user'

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
  const { headers, method, signal } = event.req
  const pass = async () => {
    if (!headers.has(STATE_HEADER)) return next()
    const answer = await next()
    countAnswer(event)
    return answer
  }
  if (method !== 'GET' || !headers.has(REREAD_HEADER)) return pass()
  const cameAt = performance.now()
  /* The change was told as soon as it was committed, by whichever pod: this one may still hold the old row. Before the line and not after it:
     whatever comes later sends a mark of its own. */
  await realtime.caughtUp()
  /* Anybody can send the header: no place for one who is not signed in. */
  const isTogether = canReadTogether()
  if (isTogether) {
    await renewSession(event)
    if (!(await isSignedIn(event))) return pass()
  }
  const knownAt = performance.now()
  /* As it is declared, `/api/claims/:id`. */
  const route = event.context.matchedRoute?.route ?? 'other'
  const slots = slotsOf(hung.get(route) === true || isDear(keyOf(event.url)))
  if (!(await slots.take(signal, cameAt))) {
    count('answers', 1, 'gone')
    return new Response(null, { status: GONE })
  }
  const waitedMs = performance.now() - knownAt
  const giveBack = holdPlace(event, slots)
  let isCut = false
  const cut = (): boolean => (isCut ||= giveBack())
  signal.addEventListener('abort', cut, { once: true })
  const deadline = setTimeout(() => {
    if (!cut()) return
    if (!hung.has(route)) {
      logger.warn(`чтение для живой страницы не ответило за ${String(HELD_MAX_MS / 1000)} с: ${route}`, { route })
    }
    hung.set(route, true)
  }, HELD_MAX_MS)
  let brought: LabelsOf<'reads'>[1] = 'unknown'
  try {
    return await metered(
      async () => {
        if (!isTogether) {
          /* One by one it is dear: read once, in the place that is taken anyway. */
          if (!(await isSignedIn(event))) giveBack()
        } else if (waitedMs > KNOWN_MS) forgetSession(event)
        const answer = await next()
        brought = countAnswer(event)
        return answer
      },
      (cost) => {
        /* The run that answers many has taken a place of its own, and counts itself. */
        const isOwn = giveBack()
        if (isOwn || isCut) countRun(route)(cost)
        if (isOwn && hung.has(route)) hung.set(route, false)
      },
    )
  } finally {
    clearTimeout(deadline)
    signal.removeEventListener('abort', cut)
    count('reads', 1, route, brought)
  }
})
