import { setUser } from '@sentry/bun'
import type { H3Event } from 'nitro/h3'

import { requestUser } from '../utils/request-user.ts'

/**
 * Пользователь запроса — всем его событиям, если проект ищет его сам, в хуке `request`; под обёртками `/access` это делают они. Middleware,
 * а не такой же хук: хуки проекта исполняются позже хуков модуля. Scope у каждого запроса свой, чистить его не нужно; IP клиента SDK
 * берёт из заголовков сам.
 */
export default function sentryUser(event: H3Event): void {
  const user = requestUser(event.context.user)
  if (user.id !== undefined) setUser(user)
}
