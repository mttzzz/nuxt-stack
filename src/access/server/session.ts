import { setTimeout as sleep } from 'node:timers/promises'

import { isTransientPgError } from '../../postgres/transient.ts'
import { askingFor } from '../../server/asking.ts'
import type { SessionUser } from '../index.ts'
import { isUser } from '../user.ts'
import { createFailureReporter, type ReadFailure, type ReportFailure } from './failure.ts'

/* REQUEST SESSION. The plugin registers the reader at startup, and the wrappers do not import it: otherwise the project would get a cycle
   "endpoint → Better Auth instance → users module → endpoint". */

/** Session in the request context. */
export interface RequestSession {
  id: string
  token: string
  /** Who signed in "as this user"; `null` means an ordinary sign-in. */
  impersonatedBy: string | null
}

export type SessionState =
  | { status: 'user'; user: SessionUser; session: RequestSession }
  | { status: 'guest' | 'banned' }
  /** There is currently no way to find out whether the person is signed in. This is not "not signed in". */
  | { status: 'unavailable'; cause: unknown }

/** Response of `auth.api.getSession({ headers, returnHeaders: true })`. The user is any object: in Better
 *  Auth it differs from the table row in small details, and the match with `SessionUser` is promised by
 *  the project's `customSession`. */
export interface SessionRead {
  headers: Headers
  response: { user: object; session: { id: string; token: string; impersonatedBy?: string | null | undefined } } | null
}

export interface SessionReader {
  /** An error with status 401 means there is no session: it was deleted during renewal. Any other one means the read failed. */
  read: (headers: Headers) => Promise<SessionRead>
  /** The sessions of many requests in one go, in their order: `sessionsTogether` of `/better-auth`. A change that a thousand tabs hear of
   *  costs a thousand readings of a session without it. Nothing is renewed: a read that a message has caused is not a visit. */
  readMany?: (headers: readonly Headers[]) => Promise<readonly SessionRead['response'][]>
  isBanned?: (user: SessionUser) => boolean
  /** Your own logging instead of a line in the log; called at most once a minute. */
  onReadFailure?: (failure: ReadFailure) => void
}

/** Everything the checks need from an event: an h3 event, a `nuxt/server` event and one assembled by hand in a test all fit. */
export interface AccessEvent {
  readonly req: { readonly headers: Headers }
  readonly url?: URL
  readonly res: { readonly headers: Headers; readonly errHeaders?: Headers }
  readonly context: object
}

interface Registered extends SessionReader {
  reportFailure: ReportFailure
}

let registered: Registered | undefined
const states = new WeakMap<object, Promise<SessionState>>()

export function registerReader(reader: SessionReader): void {
  registered = { ...reader, reportFailure: createFailureReporter(reader.onReadFailure) }
}

export const isReaderRegistered = (): boolean => registered !== undefined

/* In Better Auth errors the number is in `statusCode`: `status` there is a string. In the others it is the other way round. */
const isUnauthorized = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (('statusCode' in error && error.statusCode === 401) || ('status' in error && error.status === 401))

const RETRY_MS = 100
/* A read that has waited longer than this has met a database that is down, not a connection that was closed under it: another wait would only
   hold the person and the pool. */
const QUICK_MS = 1_000

/** During a rollout of the pooler a pooled connection is closed under the query, and the next one already goes to a live pod. The read may be
 *  repeated: it changes nothing but the time of the session. */
async function readPatiently<Found>(work: () => Promise<Found>): Promise<Found> {
  /* No part of the answer that waits for it. */
  const readFrom = () => askingFor(undefined, work)
  const started = performance.now()
  try {
    return await readFrom()
  } catch (error) {
    if (!isTransientPgError(error) || performance.now() - started > QUICK_MS) throw error
    await sleep(RETRY_MS)
    return readFrom()
  }
}

function readerOf(): Registered {
  if (registered === undefined) {
    throw new Error('[nuxt-stack] читать сессию нечем: нужен плагин Nitro с defineSessionPlugin({ read })')
  }
  return registered
}

function stateOf(response: SessionRead['response'], { isBanned }: Registered): SessionState {
  if (response === null || !isUser(response.user)) return { status: 'guest' }
  const { user, session } = response
  if (isBanned?.(user)) return { status: 'banned' }
  const { id, token, impersonatedBy = null } = session
  return { status: 'user', user, session: { id, token, impersonatedBy } }
}

async function read(headers: Headers, path?: string): Promise<{ state: SessionState; cookies: string[] }> {
  const reader = readerOf()
  let found: SessionRead
  try {
    found = await readPatiently(() => reader.read(headers))
  } catch (cause) {
    if (isUnauthorized(cause)) return { state: { status: 'guest' }, cookies: [] }
    reader.reportFailure(cause, path)
    return { state: { status: 'unavailable', cause }, cookies: [] }
  }

  const state = stateOf(found.response, reader)
  /* No cookies: for a guest, the read returns only the removal of a dead one. A request carrying it could be
     late, and its response would erase the new one already set by a sign-in or by "return from sign-in as".
     `/get-session`, by which the tab checks that the session has ended, leaves it alone as well (`portal()`). */
  return { state, cookies: state.status === 'guest' ? [] : found.headers.getSetCookie() }
}

export const canReadTogether = (): boolean => readerOf().readMany !== undefined

/** Who came with each of these headers, all in one go. */
export async function readSessionsTogether(headers: readonly Headers[], path?: string): Promise<SessionState[]> {
  const reader = readerOf()
  try {
    const found = await readPatiently(() => reader.readMany!(headers))
    if (found.length !== headers.length) throw new Error('readMany: ответов не столько, сколько заголовков')
    return found.map((response) => stateOf(response, reader))
  } catch (cause) {
    reader.reportFailure(cause, path)
    return headers.map(() => ({ status: 'unavailable', cause }))
  }
}

/** Response headers: an h3 event has two sets of them, one for the endpoint's response and one for a rejection. */
export const responseHeaders = ({ res }: AccessEvent): Headers[] =>
  res.errHeaders === undefined ? [res.headers] : [res.headers, res.errHeaders]

/* The read renews the session in the database, so the new cookie must go out with any response to a signed-in user: otherwise the old one
   lives out its lifetime, and an active person gets thrown out in the middle of work. */
async function readFor(event: AccessEvent): Promise<SessionState> {
  const { state, cookies } = await read(event.req.headers, event.url?.pathname)
  for (const headers of responseHeaders(event)) {
    for (const cookie of cookies) headers.append('set-cookie', cookie)
  }
  return state
}

/** The request's session; read once per event. */
export function requestSession(event: AccessEvent): Promise<SessionState> {
  const known = states.get(event) ?? readFor(event)
  states.set(event, known)
  return known
}

export const isSessionKnown = (event: AccessEvent): boolean => states.has(event)

/** The next one who asks reads it anew. */
export const forgetSession = (event: AccessEvent): void => void states.delete(event)

/** Reads it anew: while the event was waiting the session may have ended. */
export function rereadSession(event: AccessEvent): Promise<SessionState> {
  forgetSession(event)
  return requestSession(event)
}

/** A session known already, to a test or to `/avatars`, which keeps a verdict for a few seconds: no read will happen. */
export function assignSession(event: AccessEvent, state: SessionState): void {
  states.set(event, Promise.resolve(state))
}

/** Who came with these headers: for a web socket and other places without a wrapper. `unavailable` is not
 *  "you are not signed in": the socket is closed with code 1013, an upgrade gets a 503 response. */
export async function readSession(headers: Headers): Promise<SessionState> {
  const { state } = await read(headers)
  return state
}
