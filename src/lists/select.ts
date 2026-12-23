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
import { idValue } from './columns.ts'
import type { ListInput, Scope } from './list.ts'
import { assertNoNul, MAX_LIMIT, type NoFilters, parseFilters, single } from './query.ts'
import { refuseQuery, refuseScope } from './refusal.ts'
import { searchWhere } from './search.ts'

/* ВАРИАНТЫ ДЛЯ СЕЛЕКТА: `?search=&limit=` — список, `?selectedIds=a,b` — подписи уже выбранного. Права (`scope`) действуют и на то, и на
   другое: отдельный поиск по id отдавал бы чужие записи. */

export interface SelectItem {
  value: string | number
  label: string
}

/** Что знает выборка в `runSelect`. */
export interface SelectInput<TFilters> {
  user: SessionUser
  filters: TFilters
}

export interface SelectContext<TFilters> extends SelectInput<TFilters> {
  /** Для параметров маршрута и заголовков. */
  event: ProtectedEvent
}

/** Экземпляр drizzle проекта. */
export type SelectDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'select'>

interface CommonSelect<TSchema extends z.ZodType> {
  /** Размер списка, когда `limit` не прислали: от 1 до 200, по умолчанию 20. */
  limit?: number
  /** Схема остальных ключей адреса. */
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
  /** Колонки и выражения поиска; по первой же и порядок, если нет `orderBy`. */
  search: readonly (AnyPgColumn | SQL)[]
  /** Чьи записи видно — и в списке, и по id. */
  scope: 'all' | ((context: TContext) => Scope | Promise<Scope>)
  /** Что ещё не предлагать (уволенный, архив): только список, выбранное раньше остаётся видно. */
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
  /** Права — здесь же: чужой id не должен вернуться. */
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
      const values = ids.map((text) => idValue(id, text) ?? refuseQuery('Некорректный параметр «selectedIds»'))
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
  /* Мусор в `limit` — размер по умолчанию: список всё равно нужен. */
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

/* Право проверяет своя ручка: `ability` здесь молча ничего бы не закрыла, поэтому её запрещает тип. */
interface NoAbility {
  ability?: never
}

/** Селект без обёртки: когда ручка заворачивается по-своему. Вход и право проверяете до вызова, `scope` действует как обычно. */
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
  /** Без неё список открыт любому, кто вошёл. */
  ability?: Ability
}

/** Ручка селекта: по типу ответа Nuxt выводит тип `$fetch`. */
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
