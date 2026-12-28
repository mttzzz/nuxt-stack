import { setUser } from '@sentry/bun'
import { defineHandler, type EventHandlerRequest, type EventHandlerWithFetch, type H3Event, HTTPError } from 'nitro/h3'

import { isUnstorableText } from '../../postgres/sql-state.ts'
import { answerByState } from '../../realtime/answer.ts'
import { keyOf, notePrice, noteReader, timingOf } from '../../realtime/pace.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { deliberateHttpError } from '../../sentry/runtime/utils/http-error.ts'
import { requestUser } from '../../sentry/runtime/utils/request-user.ts'
import { type Ability, allows, type SessionUser } from '../index.ts'
import {
  SESSION_UNAVAILABLE,
  SESSION_UNAVAILABLE_MESSAGE,
  SESSION_UNAVAILABLE_RETRY_AFTER,
  UNAUTHORIZED,
} from '../session-problem.ts'
import {
  type AccessEvent,
  registerReader,
  type RequestSession,
  requestSession,
  responseHeaders,
  type SessionReader,
} from './session.ts'

export type { ReadFailure } from './failure.ts'
export {
  type AccessEvent,
  readSession,
  type RequestSession,
  type SessionRead,
  type SessionReader,
  type SessionState,
} from './session.ts'

/* ACCESS TO HANDLERS. The session is read by the wrapper, not by the `request` hook: Nitro swallows a hook error and lets the request go on
   without a user, while a wrapper error is the response. A public handler does not read the session at all. */

/** An event whose sign-in has been verified. */
export type ProtectedEvent<Event extends AccessEvent = H3Event> = Event & {
  readonly context: { user: SessionUser; session: RequestSession }
}

const REFUSALS = {
  guest: { status: 401, code: UNAUTHORIZED, message: 'Требуется авторизация' },
  banned: { status: 403, code: 'ACCOUNT_BANNED', message: 'Ваш аккаунт заблокирован' },
  unavailable: { status: 503, code: SESSION_UNAVAILABLE, message: SESSION_UNAVAILABLE_MESSAGE },
}

/* The text goes in `message`: h3 strips Cyrillic from `statusText`. `statusCode` in the body is explicit: Nuxt does not add it under all
   settings, and the browser tab uses it to tell our refusal from a gateway response. */
function refusal({ status, code, message }: { status: number; code: string; message: string }): HTTPError {
  return new HTTPError({ status, message, data: { code }, body: { statusCode: status } })
}

/** The Nitro plugin (`server/plugins/session.ts`) that tells the wrappers how to read the session. */
export function defineSessionPlugin(reader: SessionReader): () => void {
  return () => {
    registerReader(reader)
  }
}

/** Verifies the sign-in and puts the user into `event.context`; a refusal is an h3 error. Does not trust a user already there: it could
 *  have been left by an old plugin that knows nothing about banning. */
export async function authenticate<Event extends AccessEvent>(event: Event): Promise<ProtectedEvent<Event>> {
  const state = await requestSession(event)
  const { user, session } = state.status === 'user' ? state : {}
  Object.assign(event.context, { user, session })
  if (state.status !== 'user') {
    if (state.status === 'unavailable') {
      for (const headers of responseHeaders(event)) headers.set('retry-after', SESSION_UNAVAILABLE_RETRY_AFTER)
    }
    throw refusal(REFUSALS[state.status])
  }
  setUser(requestUser(state.user))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- both fields are filled above */
  return event as ProtectedEvent<Event>
}

/** The second step inside a handler, when the permission depends on loaded data:
 *  `authorize(event, editPartner, partnerId)`. Throws 403 if not allowed. */
export function authorize<Args extends unknown[]>(
  event: { readonly context: { readonly user: SessionUser } },
  ability: Ability<Args>,
  ...args: Args
): void {
  if (!allows(ability, event.context.user, ...args)) {
    throw refusal({ status: 403, code: 'FORBIDDEN', message: ability.message })
  }
}

/** Verifies the sign-in and the permission, same as `defineProtectedEventHandler`, for a project's own wrapper. */
export async function protect<Event extends AccessEvent>(
  event: Event,
  ability: Ability,
): Promise<ProtectedEvent<Event>> {
  const authenticated = await authenticate(event)
  authorize(authenticated, ability)
  return authenticated
}

const logger = createLogger('access')

/* A null byte passes `z.string()`, but Postgres does not store it. We catch the database's refusal instead
   of searching every request for the character: input can be a body, a URL or a file name. The log line is
   for when the character came from a third-party API, not a person. */

/** Runs the handler; a character the database does not store is a 400 refusal, not a 500.
 *  The package's wrappers already include it, your own on top of `protect` needs it. */
export async function refuseUnstorable<Event extends AccessEvent, Result>(
  event: Event,
  handler: (event: Event) => Result | Promise<Result>,
): Promise<Result> {
  try {
    return await handler(event)
  } catch (error) {
    if (!isUnstorableText(error) || deliberateHttpError(error) !== undefined) throw error
    logger.info('база не хранит символ из запроса', { path: event.url?.pathname })
    throw refusal({ status: 400, code: 'BAD_REQUEST', message: 'Недопустимый символ в запросе' })
  }
}

/* A tab that a live message has caused to read is told how long to rest before the next time, by what the read costs, the session included,
   and by how many people read the same. */
async function timed<Result>(event: H3Event, run: () => Promise<Result>): Promise<Result> {
  const { req, res, url, context } = event
  if (req.method !== 'GET') return run()
  const key = keyOf(url)
  const startedAt = performance.now()
  const result = await run()
  notePrice(key, performance.now() - startedAt)
  if (context.user) noteReader(key, context.user.id)
  res.headers.append('server-timing', timingOf(key, false))
  return answerByState(event, result)
}

type AccessHandler<Result> = EventHandlerWithFetch<EventHandlerRequest, Promise<Result>>

/* `defineHandler` is from `nitro/h3`: the `nuxt/server` wrapper holds the request body in memory to the end, and file upload would need its
   own. The body is read once. */

/** A handler for those who have the permission. */
export function defineProtectedEventHandler<Result>(
  ability: Ability,
  handler: (event: ProtectedEvent) => Result | Promise<Result>,
): AccessHandler<Result> {
  return defineHandler((event) => timed(event, async () => refuseUnstorable(await protect(event, ability), handler)))
}

/** A handler for anyone signed in: the resource itself decides access. */
export function defineAuthenticatedEventHandler<Result>(
  handler: (event: ProtectedEvent) => Result | Promise<Result>,
): AccessHandler<Result> {
  return defineHandler((event) => timed(event, async () => refuseUnstorable(await authenticate(event), handler)))
}

declare module 'nuxt/schema' {
  interface RequestEventContext {
    /** Always present under the `defineProtectedEventHandler` or `defineAuthenticatedEventHandler` wrapper, never outside it. */
    user?: SessionUser
    session?: RequestSession
  }
}

declare module 'h3' {
  interface H3EventContext {
    user?: SessionUser
    session?: RequestSession
  }
}
