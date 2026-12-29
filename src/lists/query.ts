import { z } from 'zod'

import { say as errors } from '../words/errors/index.ts'
import { say } from '../words/lists/index.ts'
import { type CursorV1, decodeCursor, type SortOrder } from './cursor.ts'
import { refuseQuery } from './refusal.ts'

/* URL PARSING without the database: pagination, sorting, search and filters. A repeated key where one value
   is expected, `limit=abc` and NUL give 400: further on they would become a 500 from Postgres. */

/** Request query: in h3 a value is a string, for a repeated key it is an array of strings. */
export type RawQuery = Readonly<Record<string, unknown>>

export const MAX_LIMIT = 200

export type NoFilters = z.ZodType<Record<string, never>>

export interface ListQueryOptions<TSortKey extends string, TSchema extends z.ZodType> {
  /** Sort keys; the values are not read here, so the list settings fit too. */
  sort: Readonly<Record<TSortKey, unknown>>
  defaultSort: { sortBy: NoInfer<TSortKey>; sortOrder: SortOrder }
  /** Schema of the other URL keys. */
  filters?: TSchema
  /** Page size when none was sent: from 1 to 200, default 50. */
  limit?: number
  /** `'page'` — numbered pages: `?page=` instead of a cursor. */
  mode?: 'page'
}

export interface ListQuery<TFilters, TSortKey extends string> {
  sortBy: TSortKey
  sortOrder: SortOrder
  limit: number
  search: string | null
  /** Cursor of this sort; `null` — the first page. */
  cursor: CursorV1 | null
  /** Page number in `page` mode; 1 otherwise. */
  page: number
  filters: TFilters
}

/** Postgres does not store NUL: any such value is a query error. */
export function assertNoNul(query: RawQuery): void {
  for (const value of Object.values(query)) {
    for (const part of Array.isArray(value) ? value : [value]) {
      if (typeof part === 'string' && part.includes('\u0000')) refuseQuery(errors.badCharacter)
    }
  }
}

/** Value of a key that must not be repeated. */
export function single(query: RawQuery, key: string): string | undefined {
  const value = query[key]
  if (value === undefined || typeof value === 'string') return value
  return refuseQuery(say.repeated(key))
}

/** URL keys, except the reserved ones, parsed by the filter schema. */
export function parseFilters<TSchema extends z.ZodType>(
  query: RawQuery,
  reserved: readonly string[],
  schema: TSchema | undefined,
): z.output<TSchema> {
  const rest = Object.fromEntries(Object.entries(query).filter(([key]) => !reserved.includes(key)))
  const parsed = (schema ?? z.object({})).safeParse(rest)
  if (!parsed.success) refuseQuery(say.badFilters, { issues: parsed.error.issues })
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- no filter schema: output is an empty object, as is the type */
  return parsed.data as z.output<TSchema>
}

/** Integer from 1 up, taken from the URL. */
function positive(text: string, name: string, max: number): number {
  const value = /^\d+$/u.test(text) ? Number(text) : 0
  if (value < 1 || value > max) refuseQuery(say.badParameter(name))
  return value
}

const RESERVED = ['cursor', 'limit', 'sortBy', 'sortOrder', 'search']

export function parseListQuery<TSortKey extends string, TSchema extends z.ZodType = NoFilters>(
  query: RawQuery,
  options: ListQueryOptions<TSortKey, TSchema>,
): ListQuery<z.output<TSchema>, TSortKey> {
  assertNoNul(query)
  const { sort, defaultSort, mode, limit: defaultLimit = 50 } = options
  const isSortKey = (key: string): key is TSortKey => Object.hasOwn(sort, key)

  const wanted = single(query, 'sortBy')
  const sortBy = wanted !== undefined && isSortKey(wanted) ? wanted : defaultSort.sortBy
  const sortOrder = single(query, 'sortOrder') ?? defaultSort.sortOrder
  if (sortOrder !== 'asc' && sortOrder !== 'desc') refuseQuery(say.badParameter('sortOrder'))

  const limitText = single(query, 'limit')
  const limit = limitText === undefined ? defaultLimit : positive(limitText, 'limit', MAX_LIMIT)
  const pageText = mode === 'page' ? single(query, 'page') : undefined
  const page = pageText === undefined ? 1 : positive(pageText, 'page', Number.MAX_SAFE_INTEGER)
  const search = single(query, 'search')?.trim() || null
  const cursor = decodeCursor(single(query, 'cursor'), sortBy, sortOrder)

  const filters = parseFilters(query, mode === 'page' ? [...RESERVED, 'page'] : RESERVED, options.filters)
  return { sortBy, sortOrder, limit, search, cursor, page, filters }
}
