/* Types on the project side (test/lists/types.test.ts): with no annotations in the call, the row, sort keys
   and filters are inferred. Everything without `@ts-expect-error` must compile; under each
   `@ts-expect-error` there is an error. */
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
    /* The people rule uses the requester as is. */
    const canBan: boolean = peoplePolicy.can(ctx, { id: 'u1', permissions: [] }, 'ban')
    const sortBy: 'createdAt' | 'total' = ctx.sortBy
    // @ts-expect-error the sort key is not just any of the strings
    const wrong: 'createdAt' = ctx.sortBy
    const status: ('open' | 'closed')[] | undefined = ctx.filters.status
    const ids: number[] | undefined = ctx.filters.id
    const from: string | undefined = ctx.filters.createdAtFrom
    // @ts-expect-error there is no such filter in the schema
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
// @ts-expect-error cursor columns are not included in the response
export const hidden = answer.data[0]?.cursorId
// @ts-expect-error the row is inferred from `fetch`, not `any`
export const wrongTitle: number | undefined = answer.data[0]?.title
// @ts-expect-error a cursor list has no page number
export const noPage = answer.page

defineListHandler(ability, {
  ...options,
  // @ts-expect-error the default sort must be one of the declared ones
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
        // @ts-expect-error there is no session here: it was not passed
        void ctx.session
        const keys = await db.select(ctx.columns).from(orders).where(ctx.where()).limit(ctx.take)
        const ids: number[] = keys.map((key) => key.cursorId)
        // @ts-expect-error `id` has the column's type, not `any`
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
  // @ts-expect-error numbered pages have no cursor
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
    // @ts-expect-error the row comes from the table, not `any`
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
  // @ts-expect-error a table select cannot be declared without `scope`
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
    // @ts-expect-error the row comes from `load`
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
    // @ts-expect-error there is no event here
    scope: ({ event }) => (event ? 'all' : undefined),
    toItem: () => ({ value: 1, label: '' }),
  })
  // @ts-expect-error your own endpoint checks the permission: `ability` would guard nothing here
  await runSelect(input, { ...common, ability: ability, scope: 'all', toItem: () => ({ value: 1, label: '' }) })
  return note
}

type Items = typeof loaded extends EventHandlerWithFetch<infer _Request, infer Response> ? Awaited<Response> : never
declare const items: Items
export const value: string | undefined = items[0]?.value

export const statics = dateRangeWhere(orders.createdAt, { kind: { moment: 'Europe/Berlin' } })

export const numbered = defineListHandler(ability, {
  ...options,
  /* For an ordinary column the depth limit is set in page mode. */
  sort: { createdAt: { column: orders.createdAt, maxDepth: 50_000 } },
  defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  mode: 'page',
  fetch: async () => ({ rows: [{ id: 1 }], totalItems: 1 }),
})

/* A preset or days from the URL in one call; dates without time never have ready-made moments. */
declare const ready: { from: Date; to: Date } | { from: string | undefined; to: string | undefined }
export const either = dateRangeWhere(orders.createdAt, { ...ready, kind: { moment: 'Europe/Berlin' } })
export const instants = dateRangeWhere(orders.createdAt, {
  from: new Date(),
  // @ts-expect-error for dates without time the bounds are days only
  kind: 'date',
})
export const missingContext = dateRangeWhere(orders.createdAt, {
  // @ts-expect-error a time zone from a function needs a context
  kind: { moment: (ctx: { zone: string }) => ctx.zone },
})
// @ts-expect-error `kind` is required
export const missingKind = dateRangeWhere(orders.createdAt, { from: '2026-01-01' })
