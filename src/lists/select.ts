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
import type { Scope } from './list.ts'
import { assertNoNul, MAX_LIMIT, type NoFilters, parseFilters, type RawQuery, single } from './query.ts'
import { refuseQuery, refuseScope } from './refusal.ts'
import { searchWhere } from './search.ts'

/* ВАРИАНТЫ ДЛЯ СЕЛЕКТА: `?search=&limit=` — список, `?selectedIds=a,b` — подписи уже выбранного. Права (`scope`) действуют и на то, и на
   другое: отдельный поиск по id отдавал бы чужие записи. */

export interface SelectItem {
  value: string | number
  label: string
}

export interface SelectContext<TFilters> {
  user: SessionUser
  /** Для параметров маршрута и заголовков. */
  event: ProtectedEvent
  filters: TFilters
}

/** Экземпляр drizzle проекта. */
export type SelectDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'select'>

interface CommonSelect<TSchema extends z.ZodType> {
  /** Без неё список открыт любому, кто вошёл. */
  ability?: Ability
  /** Размер списка, когда `limit` не прислали: от 1 до 200, по умолчанию 20. */
  limit?: number
  /** Схема остальных ключей адреса. */
  filters?: TSchema
}

export interface TableSelect<
  TTable extends PgTable,
  TItem extends SelectItem,
  TSchema extends z.ZodType,
> extends CommonSelect<TSchema> {
  db: SelectDatabase
  table: TTable
  id: AnyPgColumn
  /** Колонки и выражения поиска; по первой же и порядок, если нет `orderBy`. */
  search: readonly (AnyPgColumn | SQL)[]
  /** Чьи записи видно — и в списке, и по id. */
  scope: 'all' | ((context: SelectContext<z.output<NoInfer<TSchema>>>) => Scope | Promise<Scope>)
  /** Что ещё не предлагать (уволенный, архив): только список, выбранное раньше остаётся видно. */
  offered?: (context: SelectContext<z.output<NoInfer<TSchema>>>) => SQL | undefined | Promise<SQL | undefined>
  orderBy?: readonly (AnyPgColumn | SQL)[]
  toItem: (row: InferSelectModel<NoInfer<TTable>>) => TItem
  load?: never
  byIds?: never
}

export interface LoadSelect<TRow, TItem extends SelectItem, TSchema extends z.ZodType> extends CommonSelect<TSchema> {
  load: (input: {
    search: string | null
    limit: number
    ctx: SelectContext<z.output<NoInfer<TSchema>>>
  }) => Promise<readonly TRow[]>
  /** Права — здесь же: чужой id не должен вернуться. */
  byIds: (ids: string[], ctx: SelectContext<z.output<NoInfer<TSchema>>>) => Promise<readonly TRow[]>
  toItem: (row: NoInfer<TRow>) => TItem
  table?: never
}

interface Source {
  list: (search: string | null, limit: number) => Promise<SelectItem[]>
  selected: (ids: string[]) => Promise<SelectItem[]>
}

type Context = SelectContext<z.output<NoFilters>>

async function tableSource(options: TableSelect<PgTable, SelectItem, NoFilters>, ctx: Context): Promise<Source> {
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

function loadSource<TRow>(options: LoadSelect<TRow, SelectItem, NoFilters>, ctx: Context): Source {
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

const RESERVED = ['limit', 'search', 'selectedIds']

function selectedIds(raw: unknown): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw ?? '']).flatMap((part) => String(part).split(','))
  return [...new Set(parts.map((part) => part.trim()).filter(Boolean))]
}

/** Ручка селекта: по типу ответа Nuxt выводит тип `$fetch`. */
export type SelectHandler<TItem> = EventHandlerWithFetch<EventHandlerRequest, Promise<TItem[]>>

export function defineSelectHandler<
  TTable extends PgTable,
  TItem extends SelectItem,
  TSchema extends z.ZodType = NoFilters,
>(options: TableSelect<TTable, TItem, TSchema>): SelectHandler<TItem>
export function defineSelectHandler<TRow, TItem extends SelectItem, TSchema extends z.ZodType = NoFilters>(
  options: LoadSelect<TRow, TItem, TSchema>,
): SelectHandler<TItem>
export function defineSelectHandler(
  options: TableSelect<PgTable, SelectItem, NoFilters> | LoadSelect<object, SelectItem, NoFilters>,
): SelectHandler<SelectItem> {
  const { ability, limit: defaultLimit = 20, filters: schema } = options
  if (!(Number.isInteger(defaultLimit) && defaultLimit >= 1 && defaultLimit <= MAX_LIMIT)) {
    throw new Error(`[nuxt-stack] селект: limit — от 1 до ${MAX_LIMIT}`)
  }

  async function respond(event: ProtectedEvent): Promise<SelectItem[]> {
    const query: RawQuery = getQuery(event)
    assertNoNul(query)
    const search = single(query, 'search')?.trim() || null
    /* Мусор в `limit` — размер по умолчанию: список всё равно нужен. */
    const wanted = query.limit
    const limit =
      typeof wanted === 'string' && /^\d+$/u.test(wanted)
        ? Math.min(Math.max(Number(wanted), 1), MAX_LIMIT)
        : defaultLimit
    const ids = selectedIds(query.selectedIds)
    const ctx: Context = { user: event.context.user, event, filters: parseFilters(query, RESERVED, schema) }
    const source = options.table === undefined ? loadSource(options, ctx) : await tableSource(options, ctx)

    if (ids.length > 0 && search === null) return source.selected(ids)
    const found = await source.list(search, limit)
    if (ids.length === 0) return found
    const listed = new Set(found.map((item) => String(item.value)))
    const selected = await source.selected(ids)
    return [...selected.filter((item) => !listed.has(String(item.value))), ...found]
  }

  return ability === undefined
    ? defineAuthenticatedEventHandler(respond)
    : defineProtectedEventHandler(ability, respond)
}
