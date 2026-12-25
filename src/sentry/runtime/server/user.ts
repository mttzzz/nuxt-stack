import { setUser } from '@sentry/bun'
import type { H3Event } from 'nitro/h3'

import { requestUser } from '../utils/request-user.ts'

/**
 * The request's user, for all of its events, if the project looks the user up itself, in a `request` hook;
 * under the `/access` wrappers they do this. Middleware rather than a hook of the same kind: project hooks run
 * after module hooks. Each request has its own scope, so it needs no cleanup; the SDK takes the client IP
 * from the headers itself.
 */
export default function sentryUser(event: H3Event): void {
  const user = requestUser(event.context.user)
  if (user.id !== undefined) setUser(user)
}
