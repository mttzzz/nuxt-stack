import { DrizzleQueryError } from 'drizzle-orm/errors'

import { hasSqlState, someCause } from './sql-state.ts'

const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'

/** Нарушена уникальность. */
export const isUniqueViolation = (error: unknown): boolean => hasSqlState(error, UNIQUE_VIOLATION)

/** Строку держит ссылка из другой таблицы, либо ссылка ведёт в никуда. */
export const isForeignKeyViolation = (error: unknown): boolean => hasSqlState(error, FOREIGN_KEY_VIOLATION)

/** Запрос к базе не удался — по любой причине, не только из-за её недоступности: сужает вызывающий. */
export const isDatabaseQueryFailure = (error: unknown): boolean =>
  someCause(error, (link) => link instanceof DrizzleQueryError)
