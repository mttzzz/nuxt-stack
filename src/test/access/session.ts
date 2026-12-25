import type { H3Event } from 'nitro/h3'

import type { SessionUser } from '../../access/index.ts'
import { type AccessEvent, assignSession, type RequestSession, type SessionState } from '../../access/server/session.ts'

/** Кто пришёл с запросом. */
export type TestSession = { user: SessionUser; session?: Partial<RequestSession> } | 'guest' | 'banned' | 'unavailable'

function stateOf(session: TestSession): SessionState {
  if (session === 'unavailable') return { status: session, cause: new Error('сессию не прочитать: так задал тест') }
  if (typeof session === 'string') return { status: session }
  const { user, session: fields } = session
  return {
    status: 'user',
    user,
    session: { id: 'test-session-id', token: 'test-session', impersonatedBy: null, ...fields },
  }
}

/** Событие, на котором обёртка увидит такую сессию: `handler(withSession(event, { user }))`. Плагин сессии юниту не нужен. */
export function withSession<Event extends AccessEvent>(event: Event, session: TestSession): Event & H3Event {
  assignSession(event, stateOf(session))
  return event as Event & H3Event
}
