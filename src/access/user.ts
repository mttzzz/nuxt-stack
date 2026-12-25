import type { SessionUser } from './index.ts'

/** No string `id` means a deleted user: the session still exists, but the row in the table is already gone. For checks this is a guest. */
export function isUser(value: unknown): value is SessionUser {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string'
}
