import { type SQL, ilike, or } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

/** Образец `ILIKE` «содержит»: `%`, `_` и `\` в тексте — обычные буквы. */
export const containsPattern = (text: string): string => `%${text.replaceAll(/[\\%_]/gu, String.raw`\$&`)}%`

/** `ILIKE` по любой из колонок или выражений; пустой поиск — `undefined`. */
export function searchWhere(text: string | null | undefined, columns: readonly (AnyPgColumn | SQL)[]): SQL | undefined {
  const term = text?.trim()
  if (!term) return undefined
  const pattern = containsPattern(term)
  return or(...columns.map((column) => ilike(column, pattern)))
}
