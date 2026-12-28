import { type SQL, and, asc, desc, getColumnTable, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { getQuery } from 'nitro/h3'
import type { z } from 'zod'

import type { Ability, SessionUser } from '../access/index.ts'
import { defineProtectedEventHandler, type RequestSession } from '../access/server/index.ts'
import type { Circle } from '../realtime/protocol.ts'
import type { TransactionOf } from '../realtime/read/transaction.ts'
import { columnKey, columnKind, cursorSelection, fits, isSameColumn, timestampPrecision, toScalar } from './columns.ts'
import { type CursorV1, encodeCursor, type SortOrder } from './cursor.ts'
import {
  type ListQuery,
  type ListQueryOptions,
  MAX_LIMIT,
  type NoFilters,
  parseListQuery,
  type RawQuery,
} from './query.ts'
import { refuseDepth, refuseScope } from './refusal.ts'

/* LIST. The package builds the cursor from the columns that `fetch` added to its select: the cursor must not be
   taken from the project's row, because `name ?? ''` instead of `NULL` loses rows at the page boundary. */

/** How to sort by this key. */
export type SortColumn =
  | {
      column: AnyPgColumn
      strategy?: 'keyset'
      /** Can the result contain `NULL`. Required for another table's column: behind `LEFT JOIN` even `NOT NULL` is empty. */
      nullable?: boolean
      /** Only in `page` mode: beyond this offset it is a 400. Default 10 000. */
      maxDepth?: number
    }
  | {
      strategy: 'offset'
      /** Without a column, `fetch` builds the order, and `ctx.orderBy` is only the id tiebreaker. */
      column?: AnyPgColumn
      nullable?: boolean
      /** Beyond this offset it is a 400. Default 10 000. */
      maxDepth?: number
    }

/** Whose rows are visible: a condition, an explicit `'all'`, or a refusal (`undefined`). */
export type Scope = SQL | 'all' | undefined

export interface ScopeContext<TFilters> {
  user: SessionUser
  filters: TFilters
}

/** Columns that `fetch` adds to its select (`...ctx.columns`); they do not get into the response. Not an `interface`: drizzle's
 *  `db.select(ctx.columns)` accepts only a type alias. In fact these are columns; `SQL` is in the type so that `cursorId` of the result has
 *  the id's type and does not become `never` behind a `LEFT JOIN`. */
export type CursorColumns<TId = unknown> = {
  cursorSort: SQL
  cursorId: SQL<TId>
}

/** A `keys` row of a two-step query: the result of a select over `ctx.columns`. */
export interface CursorKey {
  cursorSort?: unknown
  cursorId: unknown
}

export interface ListContext<TFilters, TSortKey extends string, TId = unknown> extends ScopeContext<TFilters> {
  search: string | null
  sortBy: TSortKey
  sortOrder: SortOrder
  /** `null` means the first page. */
  cursor: CursorV1 | null
  columns: CursorColumns<TId>
  /** Row condition: access rights, cursor position and your own conditions. */
  where: (...own: (SQL | undefined)[]) => SQL | undefined
  /** The same without the cursor, for counters. */
  countWhere: (...own: (SQL | undefined)[]) => SQL | undefined
  orderBy: SQL[]
  /** How many rows to fetch: in a cursor list, one more than the page. */
  take: number
  skip: number
  /** Whether `totalItems` is needed: the first page of a list with a count (in `page` mode, every page). */
  withTotal: boolean
}

/** Page rows. `keys` is for a two-step query: ordering and trimming go by them, `rows` are arranged by id. */
export type ListFetched =
  | readonly object[]
  | { rows: readonly object[]; keys?: readonly CursorKey[]; totalItems?: number; extra?: unknown }

type RowOf<TResult> = TResult extends readonly (infer TRow)[]
  ? TRow
  : TResult extends { rows: readonly (infer TRow)[] }
    ? TRow
    : never
type ExtraOf<TResult> = TResult extends { extra?: infer TExtra } ? TExtra : never
type PublicRow<TRow> = 'cursorId' extends keyof TRow ? Omit<TRow, keyof CursorColumns> : TRow

export interface ListResponse<TRow, TExtra = unknown> {
  data: TRow[]
  nextCursor: string | null
  /** Only on the first page. */
  totalItems?: number
  /** Only on the first page. */
  extra?: TExtra
}

export interface PageResponse<TRow, TExtra = unknown> {
  data: TRow[]
  page: number
  limit: number
  /** The last page that will open: based on `totalItems` and `maxDepth`. */
  lastPage: number
  totalItems: number
  extra?: TExtra
}

export type ListResult<TResult, TMode> = TMode extends 'page'
  ? PageResponse<PublicRow<RowOf<TResult>>, ExtraOf<TResult>>
  : ListResponse<PublicRow<RowOf<TResult>>, ExtraOf<TResult>>

/** `TViewer` is what `scope` and `fetch` know about the viewer beyond `user`: in `defineListHandler` it is `session`. */
export interface ListOptions<
  TSortKey extends string,
  TResult extends ListFetched,
  TSchema extends z.ZodType = NoFilters,
  TMode extends 'page' | undefined = undefined,
  TId extends AnyPgColumn = AnyPgColumn,
  TViewer extends object = object,
> extends ListQueryOptions<TSortKey, TSchema> {
  /** Primary key: it breaks ties between equal sort values. */
  id: TId
  sort: Record<TSortKey, SortColumn>
  scope?: (context: ScopeContext<z.output<NoInfer<TSchema>>> & TViewer) => Scope | Promise<Scope>
  /** `false` — don't count: `ctx.withTotal` is always `false`, the response has no `totalItems`. */
  countable?: boolean
  mode?: TMode
  fetch: (
    context: ListContext<z.output<NoInfer<TSchema>>, NoInfer<TSortKey>, NoInfer<TId>['_']['data']> & TViewer,
  ) => Promise<TResult>
}

export interface ListInput {
  query: RawQuery
  user: SessionUser
}

const DEFAULT_MAX_DEPTH = 10_000

function fail(message: string): never {
  throw new Error(`[nuxt-stack] список: ${message}`)
}

/** The sort column and how to page through it. */
function sortPlan(entry: SortColumn, id: AnyPgColumn, paged: boolean) {
  const { column } = entry
  const foreign = column !== undefined && getColumnTable(column) !== getColumnTable(id)
  return {
    column,
    foreign,
    offset: paged || entry.strategy === 'offset',
    nullable: entry.nullable ?? (foreign || column?.notNull !== true),
    maxDepth: entry.maxDepth ?? DEFAULT_MAX_DEPTH,
  }
}

function checkCursorColumn(label: string, column: AnyPgColumn): void {
  const kind = columnKind(column)
  if (kind === undefined) fail(`${label}: тип ${column.getSQLType()} не годится для курсора — strategy: 'offset'`)
  if (kind === 'timestamp' && timestampPrecision(column) > 3) {
    fail(`${label}: колонка ${column.name} хранит микросекунды, курсор их теряет — нужен precision: 3`)
  }
}

/** Declaration errors: everything that would otherwise silently lose rows. */
function checkList(options: {
  id: AnyPgColumn
  sort: Record<string, SortColumn>
  limit?: number
  countable?: boolean
  mode?: 'page'
}): void {
  const { id, sort, limit, countable, mode } = options
  if (!id.notNull) fail(`id ${id.name} должен быть NOT NULL`)
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT)) {
    fail(`limit — от 1 до ${MAX_LIMIT}`)
  }
  if (mode === 'page' && countable === false) fail("режиму 'page' нужен totalItems: countable: false с ним не бывает")
  for (const [name, entry] of Object.entries(sort)) {
    const plan = sortPlan(entry, id, mode === 'page')
    if (plan.offset) continue
    if (entry.maxDepth !== undefined) fail(`«${name}»: maxDepth действует только при strategy: 'offset' и mode: 'page'`)
    if (plan.column === undefined) fail(`«${name}»: курсору нужна column`)
    if (plan.foreign && entry.nullable === undefined) {
      fail(`«${name}» — колонка другой таблицы: укажите nullable: true или false`)
    }
    checkCursorColumn(`«${name}»`, plan.column)
    checkCursorColumn('id', id)
  }
}

/** Rows after the cursor. For `NOT NULL` — a row comparison: btree starts at the right place with it, not with `OR`. */
function keysetAfter(column: AnyPgColumn, id: AnyPgColumn, cursor: CursorV1, nullable: boolean): SQL {
  const after = cursor.o === 'asc' ? sql`>` : sql`<`
  if (isSameColumn(column, id)) return sql`${id} ${after} ${cursor.t}`
  const beyond = sql`(${column}, ${id}) ${after} (${cursor.s}, ${cursor.t})`
  if (!nullable) return beyond
  /* `NULL` always goes last. */
  if (cursor.s === null) return sql`(${column} is null and ${id} ${after} ${cursor.t})`
  return sql`(${beyond} or ${column} is null)`
}

function orderOf(column: AnyPgColumn | undefined, id: AnyPgColumn, order: SortOrder, nullable: boolean): SQL[] {
  const direction = order === 'asc' ? asc : desc
  if (column === undefined) return [direction(id)]
  /* For `NOT NULL`, no `nulls …`: the extra word prevents using a plain index. */
  const primary = nullable ? sql`${direction(column)} nulls last` : direction(column)
  return isSameColumn(column, id) ? [primary] : [primary, direction(id)]
}

/** Arranges the second-step rows in key order; there can be several rows per key (a group). */
function arrange(keys: readonly CursorKey[], rows: readonly object[], id: AnyPgColumn): object[] {
  const idKey = columnKey(id)
  const byId = new Map<string, object[]>()
  for (const row of rows) {
    const value = toScalar(id, Reflect.get(row, idKey))
    if (value === null) fail(`строки rows должны нести поле «${idKey}»: по нему они расставляются по keys`)
    const group = byId.get(String(value))
    if (group === undefined) byId.set(String(value), [row])
    else group.push(row)
  }
  return keys.flatMap(({ cursorId }) => byId.get(String(toScalar(id, cursorId))) ?? [])
}

function withoutCursor(row: object): object {
  if (!('cursorId' in row)) return row
  const { cursorId: _id, cursorSort: _sort, ...rest } = row as CursorKey
  return rest
}

async function execute<
  TSortKey extends string,
  TResult extends ListFetched,
  TSchema extends z.ZodType,
  TMode extends 'page' | undefined,
  TId extends AnyPgColumn,
  TViewer extends object,
>(
  options: ListOptions<TSortKey, TResult, TSchema, TMode, TId, TViewer>,
  parsed: ListQuery<z.output<TSchema>, TSortKey>,
  viewer: TViewer & { user: SessionUser },
): Promise<ListResult<TResult, TMode>> {
  const { sortBy, sortOrder, limit, search, filters, page } = parsed
  const { id, mode, countable = true } = options
  const paged = mode === 'page'
  const { column, offset, nullable, maxDepth } = sortPlan(options.sort[sortBy], id, paged)

  let cursor: CursorV1 | null = null
  let skip = 0
  if (paged) {
    skip = (page - 1) * limit
  } else if (parsed.cursor !== null) {
    const { s, t } = parsed.cursor
    if (offset) {
      if (s === null && /^\d{1,15}$/u.test(t)) {
        cursor = parsed.cursor
        skip = Number(t)
      }
    } else if (column !== undefined && (s === null ? nullable : fits(column, s)) && fits(id, t)) {
      cursor = parsed.cursor
    }
  }
  if (skip > maxDepth) refuseDepth(maxDepth)

  let scope: SQL | undefined
  if (options.scope !== undefined) {
    const answer = await options.scope({ ...viewer, filters })
    if (!answer) refuseScope()
    if (answer !== 'all') scope = answer
  }

  const after =
    cursor === null || offset || column === undefined ? undefined : keysetAfter(column, id, cursor, nullable)
  const withTotal = countable && (paged || cursor === null)
  const columns = { cursorSort: offset || column === undefined ? id : cursorSelection(column), cursorId: id }
  const fetched: ListFetched = await options.fetch({
    ...viewer,
    filters,
    search,
    sortBy,
    sortOrder,
    cursor,
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- columns instead of SQL: select accepts them the same way */
    columns: columns as unknown as CursorColumns<TId['_']['data']>,
    where: (...own) => and(scope, after, ...own),
    countWhere: (...own) => and(scope, ...own),
    orderBy: orderOf(column, id, sortOrder, nullable),
    take: paged ? limit : limit + 1,
    skip,
    withTotal,
  })

  const { rows, keys, totalItems, extra } = 'rows' in fetched ? fetched : { rows: fetched }
  const ordered: readonly object[] = keys ?? rows
  const [first] = ordered
  if ((keys !== undefined || !offset) && first !== undefined && !('cursorId' in first)) {
    fail('fetch не добавил колонки курсора: спредьте ctx.columns в select строк или keys')
  }
  const data = (keys === undefined ? rows.slice(0, limit) : arrange(keys.slice(0, limit), rows, id)).map(withoutCursor)

  if (paged) {
    if (totalItems === undefined) fail("режиму 'page' нужен totalItems от fetch")
    const lastPage = Math.min(Math.max(1, Math.ceil(totalItems / limit)), Math.floor(maxDepth / limit) + 1)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only types know the response shape from mode and fetch rows */
    return { data, page, limit, lastPage, totalItems, extra } as unknown as ListResult<TResult, TMode>
  }

  let nextCursor: string | null = null
  if (ordered.length > limit) {
    if (offset || column === undefined) {
      nextCursor = encodeCursor({ k: sortBy, o: sortOrder, s: null, t: String(skip + limit) })
    } else {
      const last = ordered[limit - 1]!
      const s = toScalar(column, Reflect.get(last, 'cursorSort'))
      /* With `NULL` instead of the promised value, the next request would start the list over, and so on endlessly. */
      if (s === null && !nullable) fail(`«${sortBy}» объявлена без пустых значений, а в выборке NULL: nullable: true`)
      const t = toScalar(id, Reflect.get(last, 'cursorId'))
      if (typeof t === 'number' && Math.abs(t) > Number.MAX_SAFE_INTEGER) {
        fail(
          `id ${id.name} за пределом 2^53 в режиме number теряет цифры: объявите колонку mode: 'bigint' или 'string'`,
        )
      }
      nextCursor = encodeCursor({ k: sortBy, o: sortOrder, s, t: String(t) })
    }
  }
  const response = {
    data,
    nextCursor,
    totalItems: withTotal ? totalItems : undefined,
    extra: cursor === null ? extra : undefined,
  }
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only types know the response shape from mode and fetch rows */
  return response as unknown as ListResult<TResult, TMode>
}

/** A list without the wrapper: when own checks are needed before the query (404 by `:id`, preparing the viewer). */
export async function runList<
  TSortKey extends string,
  TResult extends ListFetched,
  TSchema extends z.ZodType = NoFilters,
  TMode extends 'page' | undefined = undefined,
  TId extends AnyPgColumn = AnyPgColumn,
>(
  { query, user }: ListInput,
  options: ListOptions<TSortKey, TResult, TSchema, TMode, TId>,
): Promise<ListResult<TResult, TMode>> {
  checkList(options)
  return execute(options, parseListQuery(query, options), { user })
}

/** List endpoint for those who have the permission. Declaration errors are thrown immediately, on module load. */
export function defineListHandler<
  TSortKey extends string,
  TResult extends ListFetched,
  TSchema extends z.ZodType = NoFilters,
  TMode extends 'page' | undefined = undefined,
  TId extends AnyPgColumn = AnyPgColumn,
>(ability: Ability, options: ListOptions<TSortKey, TResult, TSchema, TMode, TId, { session: RequestSession }>) {
  checkList(options)
  return defineProtectedEventHandler(ability, (event) => {
    const { user, session } = event.context
    return execute(options, parseListQuery(getQuery(event), options), { user, session })
  })
}

/** What a run of a live list knows: whose it is, and the snapshot it reads. */
interface LiveViewer<Db> {
  /** The circle that shares the answer, by the `scope` of `defineLiveRead`. */
  circle: Circle
  db: Db
}

type LiveListOptions<
  TSortKey extends string,
  TResult extends ListFetched,
  TSchema extends z.ZodType,
  TMode extends 'page' | undefined,
  TId extends AnyPgColumn,
  Db,
> = Omit<ListOptions<TSortKey, TResult, TSchema, TMode, TId>, 'scope' | 'fetch'> & {
  scope?: (context: { filters: z.output<NoInfer<TSchema>> } & LiveViewer<Db>) => Scope | Promise<Scope>
  fetch: (
    context: Omit<ListContext<z.output<NoInfer<TSchema>>, NoInfer<TSortKey>, NoInfer<TId>['_']['data']>, 'user'> &
      LiveViewer<Db>,
  ) => Promise<TResult>
}

/**
 * A list of `defineLiveRead` (`/realtime/read`), with the options of `defineListHandler`: `scope` and `fetch` get `circle` in place of the
 * person, who is not known to a run shared by many, and `db`, the snapshot of the run.
 *
 *     defineLiveRead({ db, access: viewClaims, scope: …, ...listRead<typeof db>()({ id: claims.id, sort: …, fetch: … }) })
 */
export const listRead =
  <Db extends object>() =>
  <
    TSortKey extends string,
    TResult extends ListFetched,
    TSchema extends z.ZodType = NoFilters,
    TMode extends 'page' | undefined = undefined,
    TId extends AnyPgColumn = AnyPgColumn,
  >(
    options: LiveListOptions<TSortKey, TResult, TSchema, TMode, TId, TransactionOf<Db>>,
  ) => {
    checkList(options)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same list, of a viewer without `user` */
    const list = options as unknown as ListOptions<TSortKey, TResult, TSchema, TMode, TId>
    return {
      query: { parse: (raw: RawQuery) => parseListQuery(raw, options) },
      read({
        scope,
        query,
        db,
      }: {
        scope: Circle
        query: ListQuery<z.output<TSchema>, TSortKey>
        db: TransactionOf<Db>
      }) {
        /* oxlint-disable-next-line typescript/no-unsafe-type-assertion */
        return execute(list, query, { circle: scope, db } as unknown as { user: SessionUser })
      },
    }
  }
