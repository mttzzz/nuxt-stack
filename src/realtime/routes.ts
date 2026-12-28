/* THE PASSES: `GET /api/realtime/token` for a connection, `POST /api/realtime/item` for one record. A pass lives for minutes by itself, so
   the session is read from the database: Better Auth's cookie would let in one that has been ended. In an «enter as» visit the pass is of
   the person seen, the session its own. */

import { defineHandler, type EventHandler, type H3Event, readBody } from 'nitro/h3'

import { authenticate, type ProtectedEvent, refuseUnstorable } from '../access/server/index.ts'
import { isFields } from '../errors/fields.ts'
import { badRequestAppError, createAppError, forbiddenAppError } from '../errors/server.ts'
import { gateFromEnv, type Reply } from './gate-client.ts'
import type { CirclesOf, ItemRules } from './index.ts'
import { type GateCalls, isCircle, type RealtimeItemPass, type RealtimePass } from './protocol.ts'
import type { RouteName } from './route-table.ts'
import type { Sender } from './send.ts'

export const PASS_SECONDS = 600

/* `better-auth.session_data`, `__Secure-my-app.session_data.0`: the session as it was minutes ago. */
const CACHED_SESSION = /^\s*[^=]*session_data(?:\.\d+)?=/u

function withoutCachedSession({ headers }: Request): Headers {
  const fresh = new Headers(headers)
  const cookies = (headers.get('cookie') ?? '').split(';').filter((cookie) => !CACHED_SESSION.test(cookie))
  fresh.set('cookie', cookies.join(';'))
  return fresh
}

/* A gate that is not there is not a failure: the tab stays without live messages and asks no more. */
const pass = <Result>(work: (context: ProtectedEvent['context'], event: H3Event) => Promise<Result>): EventHandler =>
  defineHandler(async (event) => {
    for (const headers of [event.res.headers, event.res.errHeaders]) headers.set('cache-control', 'no-store')
    const { req, res, url, context } = event
    /* An event of its own, or the session read by a middleware from the cookie would be the answer. The cookies of a renewal go into the
       answer of the real one. */
    const read = await authenticate({ req: { headers: withoutCachedSession(req) }, res, url, context })
    return refuseUnstorable(event, () => work(read.context, event))
  })

function answerOf<Call extends keyof GateCalls>(reply: Reply<Call>): GateCalls[Call]['answer'] {
  if (reply.is === 'done') return reply.answer
  if (reply.is === 'lost') throw createAppError({ statusCode: 503, message: 'Живые обновления сейчас недоступны' })
  throw new Error(`[nuxt-stack] шлюз не выдал пропуск: ${reply.why}`)
}

export function createRoutes(
  items: ItemRules,
  circlesOf: CirclesOf,
  { call }: Pick<Sender, 'call'>,
): Record<RouteName, EventHandler> {
  return {
    token: pass(async (who): Promise<RealtimePass | undefined> => {
      const gate = gateFromEnv()
      if (!gate) return undefined
      const circles = await circlesOf(who)
      const { token } = answerOf(await call(gate, 'token', { user: who.user.id, circles, seconds: PASS_SECONDS }))
      return { token, seconds: PASS_SECONDS }
    }),

    item: pass(async ({ user }, event): Promise<RealtimeItemPass | undefined> => {
      const body: unknown = await readBody(event).catch(() => undefined)
      const item = isFields(body) && typeof body.item === 'string' ? body.item : ''
      const circle = `item/${item}`
      const { kind = '', id = '' } = /^(?<kind>[^/]+)\/(?<id>.+)$/u.exec(item)?.groups ?? {}
      if (!isCircle(circle) || id === '') throw badRequestAppError('Не указана запись')
      const rule = Object.hasOwn(items, kind) ? items[kind] : undefined
      if ((await rule?.(user, id)) !== true) throw forbiddenAppError()
      const gate = gateFromEnv()
      if (!gate) return undefined
      return {
        ...answerOf(await call(gate, 'itemToken', { user: user.id, circle, seconds: PASS_SECONDS })),
        seconds: PASS_SECONDS,
      }
    }),
  }
}
