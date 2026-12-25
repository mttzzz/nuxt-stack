/* Готовые вопросы — только к таблицам, устройство которых знает сам пакет. */

import { sql } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'

import { operations } from '../operations/schema.ts'
import type { SessionTable } from '../sessions/index.ts'
import type { Check } from './ask.ts'

/** Ключи операций (`/operations`): под умер посреди работы, и человеку ответили «неизвестно, выполнилось ли». Строки живут сутки — спрашивайте
 *  каждую ночь. */
export const interruptedOperations: Check = {
  says: 'действие оборвалось на середине, исход неизвестен',
  find: sql`
    select ${operations.key} as id from ${operations}
    where ${operations.state} = 'running' and ${operations.heartbeatAt} < now() - interval '1 minute'`,
}

/** Таблица `user` Better Auth с плагином `admin`. */
type UserTable = PgTable & {
  id: AnyPgColumn<{ data: string }>
  banned: AnyPgColumn<{ data: boolean }>
  banExpires: AnyPgColumn<{ data: Date }>
}

/** Сессии Better Auth: заблокированный всё ещё внутри — под своим именем или под чужим. `banUser` входов «как» не кончает, это делает `endUser` из
 *  `/sessions`. */
export function bannedStillSignedIn({
  sessions,
  users,
}: {
  sessions: Required<SessionTable>
  users: UserTable
}): Check {
  return {
    says: 'заблокированный человек всё ещё внутри',
    find: sql`
      select ${sessions.id} as id from ${sessions}
      join ${users} on ${users.id} in (${sessions.userId}, ${sessions.impersonatedBy})
      where ${sessions.expiresAt} > now() and ${users.banned}
        and (${users.banExpires} is null or ${users.banExpires} > now())`,
  }
}
