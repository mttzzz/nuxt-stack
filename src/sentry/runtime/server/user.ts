import { setUser } from '@sentry/bun'
import type { H3Event } from 'nitro/h3'

import { requestUser } from '../utils/request-user.ts'

/**
 * Пользователь запроса — всем его событиям. Middleware, а не хук `request`: `event.context.user` проект заполняет в своём хуке `request`,
 * а он исполняется позже хуков модуля. Scope у каждого запроса свой, чистить его не нужно; IP клиента SDK берёт из заголовков сам.
 */
export default function sentryUser(event: H3Event): void {
  const user = requestUser(event.context.user)
  if (user.id !== undefined) setUser(user)
}
