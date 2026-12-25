/* Ready-made checks: only for tables whose structure the package itself knows. */

import { sql } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'

import { operations } from '../operations/schema.ts'
import type { SessionTable } from '../sessions/index.ts'
import type { Check } from './ask.ts'

/** Operation keys (`/operations`): a pod died in the middle of the work, and the person was told «неизвестно, выполнилось ли». Rows live for a
 *  day, so ask every night. */
export const interruptedOperations: Check = {
  says: 'действие оборвалось на середине, исход неизвестен',
  find: sql`
    select ${operations.key} as id from ${operations}
    where ${operations.state} = 'running' and ${operations.heartbeatAt} < now() - interval '1 minute'`,
}

/** The `user` table of Better Auth with the `admin` plugin. */
type UserTable = PgTable & {
  id: AnyPgColumn<{ data: string }>
  banned: AnyPgColumn<{ data: boolean }>
  banExpires: AnyPgColumn<{ data: Date }>
}

/** Better Auth sessions: a banned user is still signed in, under their own name or someone else's. `banUser` does not end "sign in as"
 *  sessions; `endUser` from `/sessions` does that. */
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
