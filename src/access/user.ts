import type { SessionUser } from './index.ts'

/** Без строкового `id` — удалённый пользователь: сессия ещё есть, а строки в таблице уже нет. Для проверок это гость. */
export function isUser(value: unknown): value is SessionUser {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string'
}
