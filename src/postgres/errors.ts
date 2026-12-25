import { DrizzleQueryError } from 'drizzle-orm/errors'

import { hasSqlState, someCause } from './sql-state.ts'

const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'

/** Uniqueness violated. */
export const isUniqueViolation = (error: unknown): boolean => hasSqlState(error, UNIQUE_VIOLATION)

/** The row is held by a reference from another table, or a reference points nowhere. */
export const isForeignKeyViolation = (error: unknown): boolean => hasSqlState(error, FOREIGN_KEY_VIOLATION)

/** A database query failed, for any reason, not only the database being unavailable: the caller narrows it. */
export const isDatabaseQueryFailure = (error: unknown): boolean =>
  someCause(error, (link) => link instanceof DrizzleQueryError)
