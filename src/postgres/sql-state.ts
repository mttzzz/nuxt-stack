import { CAUSE_DEPTH } from './root-cause.ts'

/* No `drizzle-orm`: the endpoint wrappers use this too, and a project with them may have no database. */

/* Drizzle wraps a driver failure in DrizzleQueryError, and there can be more wrappers on top: search the whole `cause` chain. */
export function someCause(error: unknown, matches: (link: Error) => boolean): boolean {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    if (matches(link)) return true
    link = link.cause
  }
  return false
}

/** postgres.js has it in `code`, Bun.SQL in `errno`: there `code` is taken by a label of its own. */
export const hasSqlState = (error: unknown, state: string): boolean =>
  someCause(error, (link) => ('code' in link && link.code === state) || ('errno' in link && link.errno === state))

/** Text with a character Postgres does not store (null byte): `22021` in text, `22P05` in jsonb. */
export const isUnstorableText = (error: unknown): boolean => hasSqlState(error, '22021') || hasSqlState(error, '22P05')

/** The wait for a lock ran out (`lock_timeout`). */
export const isLockTimeout = (error: unknown): boolean => hasSqlState(error, '55P03')
