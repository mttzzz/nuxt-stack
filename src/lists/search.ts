import { type SQL, ilike, or } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

/** `ILIKE` "contains" pattern: `%`, `_` and `\` in the text are ordinary characters. */
export const containsPattern = (text: string): string => `%${text.replaceAll(/[\\%_]/gu, String.raw`\$&`)}%`

/** `ILIKE` over any of the columns or expressions; an empty search gives `undefined`. */
export function searchWhere(text: string | null | undefined, columns: readonly (AnyPgColumn | SQL)[]): SQL | undefined {
  const term = text?.trim()
  if (!term) return undefined
  const pattern = containsPattern(term)
  return or(...columns.map((column) => ilike(column, pattern)))
}
