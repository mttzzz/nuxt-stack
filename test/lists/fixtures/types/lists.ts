/* Типы на стороне проекта (test/lists/types.test.ts): без аннотаций в вызове выводятся строка, ключи сортировки и фильтры. Всё без
   `@ts-expect-error` обязано собраться, под каждым `@ts-expect-error` — ошибка. */
import { defineRelations, eq } from 'drizzle-orm'
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import type { EventHandlerWithFetch } from 'nitro/h3'
import { z } from 'zod'

import type { Ability } from '../../../../src/access/index.ts'
import {
  dateRange,
  dateRangeWhere,
  defineListHandler,
  defineSelectHandler,
  enumArray,
  idArray,
  intFilter,
  runList,
  runSelect,
} from '../../../../src/lists/index.ts'
import { byPermissions, definePeoplePolicy } from '../../../../src/people/index.ts'

declare module '../../../../src/access/index.ts' {
  interface Register {
    user: { id: string; permissions: string[]; companyId: number; timeZone: string }
  }
}

const orders = pgTable('orders', {
  id: integer().primaryKey(),
  companyId: integer('company_id').notNull(),
  title: text().notNull(),
  comment: text(),
  createdAt: timestamp('created_at', { precision: 3, withTimezone: true }).notNull(),
})

const db = drizzle.mock({ relations: defineRelations({ orders }) })
declare const ability: Ability

const filters = z.object({
  ...dateRange('createdAt').shape,
  status: enumArray(['open', 'closed']).optional(),
  id: idArray(orders.id).optional(),
  min: intFilter().optional(),
})

const peoplePolicy = definePeoplePolicy({
  outranks: byPermissions(({ permissions }: { permissions: readonly string[] }) => permissions),
})

const options = {
  id: orders.id,
  sort: { createdAt: { column: orders.createdAt }, total: { strategy: 'offset' as const } },
}

export const list = defineListHandler(ability, {
  ...options,
  defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  filters,
  scope: ({ user, session, filters: parsed }) =>
    parsed.min && session.impersonatedBy === null ? 'all' : eq(orders.companyId, user.companyId),
  fetch: async (ctx) => {
    /* Правило людей берёт того, кто спрашивает, как есть. */
    const canBan: boolean = peoplePolicy.can(ctx, { id: 'u1', permissions: [] }, 'ban')
    const sortBy: 'createdAt' | 'total' = ctx.sortBy
    // @ts-expect-error ключ сортировки — не любой из строк
    const wrong: 'createdAt' = ctx.sortBy
    const status: ('open' | 'closed')[] | undefined = ctx.filters.status
    const ids: number[] | undefined = ctx.filters.id
    const from: string | undefined = ctx.filters.createdAtFrom
    // @ts-expect-error такого фильтра в схеме нет
    const missing = ctx.filters.dateFrom
    const range = dateRangeWhere(
      orders.createdAt,
      { from, to: ctx.filters.createdAtTo, kind: { moment: (context: typeof ctx) => context.user.timeZone } },
      ctx,
    )
    const rows = await db
      .select({ ...ctx.columns, id: orders.id, title: orders.title, comment: orders.comment })
      .from(orders)
      .where(ctx.where(range))
      .orderBy(...ctx.orderBy)
      .limit(ctx.take)
      .offset(ctx.skip)
    return { rows, extra: { sortBy, wrong, status, ids, missing, canBan } }
  },
})

type Answer = typeof list extends EventHandlerWithFetch<infer _Request, infer Response> ? Awaited<Response> : never
declare const answer: Answer
export const title: string | undefined = answer.data[0]?.title
export const comment: string | null | undefined = answer.data[0]?.comment
export const next: string | null = answer.nextCursor
export const extraSort: 'createdAt' | 'total' | undefined = answer.extra?.sortBy
// @ts-expect-error колонки курсора в ответ не входят
export const hidden = answer.data[0]?.cursorId
// @ts-expect-error строка выведена из fetch, а не any
export const wrongTitle: number | undefined = answer.data[0]?.title
// @ts-expect-error у курсорного списка нет номера страницы
export const noPage = answer.page

defineListHandler(ability, {
  ...options,
  // @ts-expect-error сортировка по умолчанию — из объявленных
  defaultSort: { sortBy: 'gone', sortOrder: 'desc' },
  fetch: async () => [],
})

export async function twoStep(user: { id: string; permissions: string[]; companyId: number; timeZone: string }) {
  const page = await runList(
    { query: {}, user },
    {
      ...options,
      defaultSort: { sortBy: 'total', sortOrder: 'asc' },
      mode: 'page',
      fetch: async (ctx) => {
        // @ts-expect-error сессии здесь нет: её не передавали
        void ctx.session
        const keys = await db.select(ctx.columns).from(orders).where(ctx.where()).limit(ctx.take)
        const ids: number[] = keys.map((key) => key.cursorId)
        // @ts-expect-error id — тип колонки, а не any
        const names: string[] = ids.length > 0 ? keys.map((key) => key.cursorId) : []
        return {
          keys,
          rows: [{ id: 1, label: names[0] ?? 'a' }],
          totalItems: await db.$count(orders, ctx.countWhere()),
        }
      },
    },
  )
  const label: string | undefined = page.data[0]?.label
  const total: number = page.totalItems + page.page + page.limit + page.lastPage
  // @ts-expect-error у страниц с номерами курсора нет
  const cursor = page.nextCursor
  return { label, total, cursor }
}

export const bare = defineSelectHandler({
  db,
  table: orders,
  id: orders.id,
  search: [orders.title],
  scope: 'all',
  toItem: (row) => {
    const text: string | null = row.comment
    // @ts-expect-error строка — из таблицы, а не any
    const nope: number = row.title
    return { value: row.id, label: `${row.title}${text}${nope}` }
  },
})

export const scoped = defineSelectHandler({
  db,
  table: orders,
  id: orders.id,
  search: [orders.title],
  filters: z.object({ kind: z.string().optional() }),
  scope: ({ user, filters: parsed, event }) =>
    parsed.kind && event.url ? eq(orders.companyId, user.companyId) : 'all',
  toItem: (row) => ({ value: row.id, label: row.title }),
})

defineSelectHandler({
  db,
  // @ts-expect-error без scope селект по таблице не объявить
  table: orders,
  id: orders.id,
  search: [orders.title],
  toItem: () => ({ value: 1, label: '' }),
})

export const loaded = defineSelectHandler({
  filters: z.object({ kind: z.string().optional() }),
  load: async ({ ctx, limit }) => [{ code: ctx.filters.kind ?? 'a', weight: limit }],
  byIds: async (ids) => ids.map((id) => ({ code: id, weight: 0 })),
  toItem: (row) => {
    // @ts-expect-error строка — из load
    const nope = row.gone
    return { value: row.code, label: `${row.weight}${nope}` }
  },
})

export async function wrapped(user: { id: string; permissions: string[]; companyId: number; timeZone: string }) {
  const input = { query: {}, user }
  const common = { db, table: orders, id: orders.id, search: [orders.title] }
  const found = await runSelect(input, {
    ...common,
    filters: z.object({ kind: z.string().optional() }),
    scope: ({ user: who, filters: parsed }) => (parsed.kind ? eq(orders.companyId, who.companyId) : 'all'),
    toItem: (row) => ({ value: row.id, label: row.title, comment: row.comment }),
  })
  const note: string | null | undefined = found[0]?.comment
  await runSelect(input, {
    ...common,
    // @ts-expect-error события здесь нет
    scope: ({ event }) => (event ? 'all' : undefined),
    toItem: () => ({ value: 1, label: '' }),
  })
  // @ts-expect-error право проверяет своя ручка: здесь `ability` ничего бы не закрыла
  await runSelect(input, { ...common, ability: ability, scope: 'all', toItem: () => ({ value: 1, label: '' }) })
  return note
}

type Items = typeof loaded extends EventHandlerWithFetch<infer _Request, infer Response> ? Awaited<Response> : never
declare const items: Items
export const value: string | undefined = items[0]?.value

export const statics = dateRangeWhere(orders.createdAt, { kind: { moment: 'Europe/Berlin' } })

export const numbered = defineListHandler(ability, {
  ...options,
  /* У обычной колонки предел глубины задаётся в режиме page. */
  sort: { createdAt: { column: orders.createdAt, maxDepth: 50_000 } },
  defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  mode: 'page',
  fetch: async () => ({ rows: [{ id: 1 }], totalItems: 1 }),
})

/* Пресет или дни из адреса — одним вызовом; у дат без времени готовых моментов не бывает. */
declare const ready: { from: Date; to: Date } | { from: string | undefined; to: string | undefined }
export const either = dateRangeWhere(orders.createdAt, { ...ready, kind: { moment: 'Europe/Berlin' } })
export const instants = dateRangeWhere(orders.createdAt, {
  from: new Date(),
  // @ts-expect-error у дат без времени границы — только дни
  kind: 'date',
})
export const missingContext = dateRangeWhere(orders.createdAt, {
  // @ts-expect-error зоне из функции нужен контекст
  kind: { moment: (ctx: { zone: string }) => ctx.zone },
})
// @ts-expect-error `kind` обязателен
export const missingKind = dateRangeWhere(orders.createdAt, { from: '2026-01-01' })
