import { type AnyRelations, type InferSelectModel, type SQL, and, asc, inArray } from 'drizzle-orm'
import type { AnyPgColumn, PgAsyncDatabase, PgQueryResultHKT, PgTable } from 'drizzle-orm/pg-core'
import { type EventHandlerRequest, type EventHandlerWithFetch, getQuery } from 'nitro/h3'
import type { z } from 'zod'

import type { Ability, SessionUser } from '../access/index.ts'
import {
  defineAuthenticatedEventHandler,
  defineProtectedEventHandler,
  type ProtectedEvent,
} from '../access/server/index.ts'
import { say } from '../words/lists/index.ts'
import { idValue } from './columns.ts'
import type { ListInput, Scope } from './list.ts'
import { assertNoNul, MAX_LIMIT, type NoFilters, parseFilters, single } from './query.ts'
import { refuseQuery, refuseScope } from './refusal.ts'
import { searchWhere } from './search.ts'

/* OPTIONS FOR A SELECT: `?search=&limit=` is the list, `?selectedIds=a,b` is the labels of what is already
   selected. Permissions (`scope`) apply to both: a separate lookup by id would return other people's records. */

export interface SelectItem {
  value: string | number
  label: string
}

/** What the query in `runSelect` knows. */
export interface SelectInput<TFilters> {
  user: SessionUser
  filters: TFilters
}

export interface SelectContext<TFilters> extends SelectInput<TFilters> {
  /** For route parameters and headers. */
  event: ProtectedEvent
}

/** The project's drizzle instance. */
export type SelectDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'select'>

interface CommonSelect<TSchema extends z.ZodType> {
  /** List size when `limit` was not sent: from 1 to 200, default 20. */
  limit?: number
  /** Schema of the other URL keys. */
  filters?: TSchema
}

export interface TableSelect<
  TTable extends PgTable,
  TItem extends SelectItem,
  TSchema extends z.ZodType,
  TContext = SelectContext<z.output<NoInfer<TSchema>>>,
> extends CommonSelect<TSchema> {
  db: SelectDatabase
  table: TTable
  id: AnyPgColumn
  /** Search columns and expressions; the first one also sets the order if there is no `orderBy`. */
  search: readonly (AnyPgColumn | SQL)[]
  /** Whose records are visible, both in the list and by id. */
  scope: 'all' | ((context: TContext) => Scope | Promise<Scope>)
  /** What else not to offer (dismissed employee, archive): list only, a previous selection stays visible. */
  offered?: (context: TContext) => SQL | undefined | Promise<SQL | undefined>
  orderBy?: readonly (AnyPgColumn | SQL)[]
  toItem: (row: InferSelectModel<NoInfer<TTable>>) => TItem
  load?: never
  byIds?: never
}

export interface LoadSelect<
  TRow,
  TItem extends SelectItem,
  TSchema extends z.ZodType,
  TContext = SelectContext<z.output<NoInfer<TSchema>>>,
> extends CommonSelect<TSchema> {
  load: (input: { search: string | null; limit: number; ctx: TContext }) => Promise<readonly TRow[]>
  /** Permissions belong here too: someone else's id must not be returned. */
  byIds: (ids: string[], ctx: TContext) => Promise<readonly TRow[]>
  toItem: (row: NoInfer<TRow>) => TItem
  table?: never
}

interface Source {
  list: (search: string | null, limit: number) => Promise<SelectItem[]>
  selected: (ids: string[]) => Promise<SelectItem[]>
}

type AnySelect<TContext> =
  | TableSelect<PgTable, SelectItem, NoFilters, TContext>
  | LoadSelect<object, SelectItem, NoFilters, TContext>

async function tableSource<TContext>(
  options: TableSelect<PgTable, SelectItem, NoFilters, TContext>,
  ctx: TContext,
): Promise<Source> {
  const { db, table, id, search, offered, toItem } = options
  let scope: SQL | undefined
  if (options.scope !== 'all') {
    const answer = await options.scope(ctx)
    if (!answer) refuseScope()
    if (answer !== 'all') scope = answer
  }
  const order = [...(options.orderBy ?? search.slice(0, 1).map((column) => asc(column))), asc(id)]
  const rows = (where: SQL | undefined) =>
    db
      .select()
      .from(table)
      .where(where)
      .orderBy(...order)
  return {
    list: async (text, limit) => {
      const where = and(scope, await offered?.(ctx), searchWhere(text, search))
      const found = await rows(where).limit(limit)
      return found.map((row) => toItem(row))
    },
    selected: async (ids) => {
      const values = ids.map((text) => idValue(id, text) ?? refuseQuery(say.badParameter('selectedIds')))
      const found = await rows(and(scope, inArray(id, values)))
      return found.map((row) => toItem(row))
    },
  }
}

function loadSource<TRow, TContext>(options: LoadSelect<TRow, SelectItem, NoFilters, TContext>, ctx: TContext): Source {
  const { load, byIds, toItem } = options
  return {
    list: async (search, limit) => {
      const found = await load({ search, limit, ctx })
      return found.map((row) => toItem(row))
    },
    selected: async (ids) => {
      const found = await byIds(ids, ctx)
      return found.map((row) => toItem(row))
    },
  }
}

const DEFAULT_LIMIT = 20
const RESERVED = ['limit', 'search', 'selectedIds']

function selectedIds(raw: unknown): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw ?? '']).flatMap((part) => String(part).split(','))
  return [...new Set(parts.map((part) => part.trim()).filter(Boolean))]
}

function checkSelect({ limit = DEFAULT_LIMIT }: CommonSelect<NoFilters>): void {
  if (Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT) return
  throw new Error(`[nuxt-stack] селект: limit — от 1 до ${MAX_LIMIT}`)
}

async function execute<TContext>(
  options: AnySelect<TContext>,
  query: ListInput['query'],
  contextOf: (filters: z.output<NoFilters>) => TContext,
): Promise<SelectItem[]> {
  assertNoNul(query)
  const search = single(query, 'search')?.trim() || null
  /* Garbage in `limit` means the default size: the list is still needed. */
  const wanted = query.limit
  const limit =
    typeof wanted === 'string' && /^\d+$/u.test(wanted)
      ? Math.min(Math.max(Number(wanted), 1), MAX_LIMIT)
      : (options.limit ?? DEFAULT_LIMIT)
  const ids = selectedIds(query.selectedIds)
  const ctx = contextOf(parseFilters(query, RESERVED, options.filters))
  const source = options.table === undefined ? loadSource(options, ctx) : await tableSource(options, ctx)

  if (ids.length > 0 && search === null) return source.selected(ids)
  const found = await source.list(search, limit)
  if (ids.length === 0) return found
  const listed = new Set(found.map((item) => String(item.value)))
  const selected = await source.selected(ids)
  return [...selected.filter((item) => !listed.has(String(item.value))), ...found]
}

/* The permission is checked by your own endpoint: `ability` here would silently protect nothing, so the type forbids it. */
interface NoAbility {
  ability?: never
}

/** Select without the wrapper: for an endpoint wrapped its own way. Check login and permission before the call; `scope` works as usual. */
export function runSelect<TTable extends PgTable, TItem extends SelectItem, TSchema extends z.ZodType = NoFilters>(
  input: ListInput,
  options: NoAbility & TableSelect<TTable, TItem, TSchema, SelectInput<z.output<NoInfer<TSchema>>>>,
): Promise<TItem[]>
export function runSelect<TRow, TItem extends SelectItem, TSchema extends z.ZodType = NoFilters>(
  input: ListInput,
  options: NoAbility & LoadSelect<TRow, TItem, TSchema, SelectInput<z.output<NoInfer<TSchema>>>>,
): Promise<TItem[]>
export async function runSelect(
  { query, user }: ListInput,
  options: AnySelect<SelectInput<z.output<NoFilters>>>,
): Promise<SelectItem[]> {
  checkSelect(options)
  return execute(options, query, (filters) => ({ user, filters }))
}

interface Guarded {
  /** Without it the list is open to anyone who is logged in. */
  ability?: Ability
}

/** Select endpoint: Nuxt infers the `$fetch` type from the response type. */
export type SelectHandler<TItem> = EventHandlerWithFetch<EventHandlerRequest, Promise<TItem[]>>

export function defineSelectHandler<
  TTable extends PgTable,
  TItem extends SelectItem,
  TSchema extends z.ZodType = NoFilters,
>(options: Guarded & TableSelect<TTable, TItem, TSchema>): SelectHandler<TItem>
export function defineSelectHandler<TRow, TItem extends SelectItem, TSchema extends z.ZodType = NoFilters>(
  options: Guarded & LoadSelect<TRow, TItem, TSchema>,
): SelectHandler<TItem>
export function defineSelectHandler(
  options: Guarded & AnySelect<SelectContext<z.output<NoFilters>>>,
): SelectHandler<SelectItem> {
  checkSelect(options)
  const respond = (event: ProtectedEvent) =>
    execute(options, getQuery(event), (filters) => ({ user: event.context.user, event, filters }))
  return options.ability === undefined
    ? defineAuthenticatedEventHandler(respond)
    : defineProtectedEventHandler(options.ability, respond)
}
