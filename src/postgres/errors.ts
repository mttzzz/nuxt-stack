import { DrizzleQueryError } from 'drizzle-orm/errors'

import { CAUSE_DEPTH } from './root-cause.ts'

const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'

/* Drizzle заворачивает отказ драйвера в DrizzleQueryError, а сверху бывают ещё обёртки: искать надо по всей цепочке `cause`. */
function someCause(error: unknown, matches: (link: Error) => boolean): boolean {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    if (matches(link)) return true
    link = link.cause
  }
  return false
}

const hasSqlState = (error: unknown, state: string): boolean =>
  someCause(error, (link) => 'code' in link && link.code === state)

/** Нарушена уникальность. */
export const isUniqueViolation = (error: unknown): boolean => hasSqlState(error, UNIQUE_VIOLATION)

/** Строку держит ссылка из другой таблицы, либо ссылка ведёт в никуда. */
export const isForeignKeyViolation = (error: unknown): boolean => hasSqlState(error, FOREIGN_KEY_VIOLATION)

/** Запрос к базе не удался — по любой причине, не только из-за её недоступности: сужает вызывающий. */
export const isDatabaseQueryFailure = (error: unknown): boolean =>
  someCause(error, (link) => link instanceof DrizzleQueryError)
