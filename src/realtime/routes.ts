/* THE PASSES: `GET /api/realtime/token` for a connection, `POST /api/realtime/item` for one record. A pass lives for minutes by itself, so
   the session is read from the database: Better Auth's cookie would let in one that has been ended. In an «enter as» visit the pass is of
   the person seen, the session its own. */

import { defineHandler, type EventHandler, type H3Event, readBody } from 'nitro/h3'

import { authenticate, type ProtectedEvent, refuseUnstorable } from '../access/server/index.ts'
import { isFields } from '../errors/fields.ts'
import { badRequestAppError, createAppError, forbiddenAppError } from '../errors/server.ts'
import { say } from '../words/errors/index.ts'
import { gateFromEnv, type Reply } from './gate-client.ts'
import type { CirclesOf, ItemRules } from './index.ts'
import { nameOfPerson } from './person.ts'
import {
  type GateCalls,
  isCircle,
  type Position,
  type RealtimeItemPass,
  type RealtimePass,
  REPORT_HEADER,
} from './protocol.ts'
import type { RouteName } from './route-table.ts'
import type { Sender } from './send.ts'
import { count, takeReport } from './stats.ts'
import type { LabelsOf } from './sums.ts'

/* Up to ten minutes, each a little different: tabs that have come back together would ask for the next pass together too. */
export const passSeconds = (): number => 540 + Math.floor(Math.random() * 60)

/* `better-auth.session_data`, `__Secure-my-app.session_data.0`: the session as it was minutes ago. */
const CACHED_SESSION = /^\s*[^=]*session_data(?:\.\d+)?=/u

function withoutCachedSession({ headers }: Request): Headers {
  const fresh = new Headers(headers)
  const cookies = (headers.get('cookie') ?? '').split(';').filter((cookie) => !CACHED_SESSION.test(cookie))
  fresh.set('cookie', cookies.join(';'))
  return fresh
}

const RESULTS: Readonly<Record<number, LabelsOf<'passes'>[1]>> = { 401: 'refused', 403: 'refused', 503: 'silent' }

/* Rights that change while they are read are read again. */
const READINGS_MAX = 3

type Who = ProtectedEvent['context']

/* A gate that is not there is not a failure: the tab stays without live messages and asks no more. */
const pass = <Pass extends RealtimePass>(
  of: LabelsOf<'passes'>[0],
  /** `read`: the person anew; `readMs`: how long ago he was read first. */
  work: (
    who: Who,
    given: { event: H3Event; read: () => Promise<Who>; readMs: () => number },
  ) => Promise<Pass | undefined>,
): EventHandler =>
  defineHandler(async (event) => {
    const startedAt = performance.now()
    for (const headers of [event.res.headers, event.res.errHeaders]) headers.set('cache-control', 'no-store')
    const { req, res, url, context } = event
    try {
      /* An event of its own, or the session read by a middleware from the cookie would be the answer. The cookies of a renewal go into the
         answer of the real one. */
      const read = async (): Promise<Who> =>
        (await authenticate({ req: { headers: withoutCachedSession(req) }, res, url, context })).context
      const { user, session } = await read()
      const readMs = (): number => performance.now() - startedAt
      const answer = await refuseUnstorable(event, () => work({ user, session }, { event, read, readMs }))
      if (answer === undefined) {
        res.status = 204
        return undefined
      }
      count('passes', 1, of, 'given')
      /* With the pass and not before it: a tab that gets none keeps its sums for the next time. */
      takeReport(req.headers.get(REPORT_HEADER), session.id)
      return { ...answer, now: Date.now(), took: Math.round(performance.now() - startedAt) }
    } catch (error) {
      const { status } = isFields(error) ? error : {}
      count('passes', 1, of, RESULTS[Number(status)] ?? 'failed')
      throw error
    }
  })

function answerOf<Call extends keyof GateCalls>(reply: Reply<Call>): GateCalls[Call]['answer'] {
  if (reply.is === 'done') return reply.answer
  if (reply.is === 'lost') {
    throw createAppError({ statusCode: 503, code: 'LIVE_UNAVAILABLE', message: say.refusals.LIVE_UNAVAILABLE })
  }
  throw new Error(`[nuxt-stack] шлюз не выдал пропуск: ${reply.why}`)
}

export function createRoutes(
  items: ItemRules,
  circlesOf: CirclesOf,
  { call }: Pick<Sender, 'call'>,
): Record<RouteName, EventHandler> {
  return {
    token: pass('connection', async (first, { read, readMs }): Promise<RealtimePass | undefined> => {
      const gate = gateFromEnv()
      if (!gate) return undefined
      let who = first
      let since: Position | undefined
      for (let left = READINGS_MAX; ; left -= 1) {
        const { user, session } = who
        const seconds = passSeconds()
        const isVisit = typeof session.impersonatedBy === 'string'
        /* oxlint-disable-next-line no-await-in-loop -- one reading after another */
        const circles = await circlesOf(who)
        const body = { user: user.id, circles, seconds, isVisit, readMs: Math.round(readMs()), since }
        /* oxlint-disable-next-line no-await-in-loop */
        const { token, at, isStale = false } = answerOf(await call(gate, 'token', body))
        if (!isStale || left === 1) {
          /* Changed once more: from the place before the last reading the tab sees it itself. */
          const stand = isStale ? since : at
          return {
            token,
            seconds,
            who: nameOfPerson(user),
            ...(stand && { positions: { [`user/${user.id}`]: stand } }),
          }
        }
        since = at
        /* oxlint-disable-next-line no-await-in-loop */
        who = await read()
      }
    }),

    item: pass('item', async ({ user }, { event }): Promise<RealtimeItemPass | undefined> => {
      const body: unknown = await readBody(event).catch(() => undefined)
      const item = isFields(body) && typeof body.item === 'string' ? body.item : ''
      const circle = `item/${item}`
      const { kind = '', id = '' } = /^(?<kind>[^/]+)\/(?<id>.+)$/u.exec(item)?.groups ?? {}
      if (!isCircle(circle) || id === '') throw badRequestAppError(say.noRecord)
      const rule = Object.hasOwn(items, kind) ? items[kind] : undefined
      if ((await rule?.(user, id)) !== true) throw forbiddenAppError()
      const gate = gateFromEnv()
      if (!gate) return undefined
      const seconds = passSeconds()
      return { ...answerOf(await call(gate, 'itemToken', { user: user.id, circle, seconds })), seconds }
    }),
  }
}
