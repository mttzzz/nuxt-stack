# Server-side lists

`/lists` is cursor and page-by-page output, filters from the address and options for selects on top of `drizzle-orm` (Postgres) and `zod`. The endpoints are built on
the `/access/server` wrappers: sign-in and permission are checked there as well.

```ts
// server/api/orders.get.ts
import { dateRange, dateRangeWhere, defineListHandler, enumArray, idArray, searchWhere } from '@mttzzz/nuxt-stack/lists'

export default defineListHandler(viewOrders, {
  id: orders.id,
  sort: {
    createdAt: { column: orders.createdAt },
    customer: { column: customers.name, nullable: true }, // column from a LEFT JOIN
  },
  defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  filters: z.object({
    status: enumArray(orders.status.enumValues).optional(),
    customerId: idArray(customers.id).optional(),
    ...dateRange('created').shape, // createdFrom and createdTo
  }),
  scope: ({ user }) => (allows(viewAllOrders, user) ? 'all' : eq(orders.ownerId, user.id)),
  async fetch(ctx) {
    const { status, customerId, createdFrom, createdTo } = ctx.filters
    const own = [
      searchWhere(ctx.search, [orders.number, orders.comment]),
      status?.length ? inArray(orders.status, status) : undefined,
      customerId?.length ? inArray(orders.customerId, customerId) : undefined,
      dateRangeWhere(orders.createdAt, { from: createdFrom, to: createdTo, kind: { moment: 'Europe/Berlin' } }),
    ]
    const [rows, totalItems] = await Promise.all([
      db
        .select({ ...ctx.columns, id: orders.id, number: orders.number, customer: customers.name })
        .from(orders)
        .leftJoin(customers, eq(customers.id, orders.customerId))
        .where(ctx.where(...own))
        .orderBy(...ctx.orderBy)
        .limit(ctx.take)
        .offset(ctx.skip),
      ctx.withTotal ? db.$count(orders, ctx.countWhere(...own)) : undefined,
    ])
    return { rows, totalItems }
  },
})

// server/api/selects/customers.get.ts
export default defineSelectHandler({
  db,
  table: customers,
  id: customers.id,
  search: [customers.name, customers.email],
  scope: ({ user }) => eq(customers.ownerId, user.id), // or 'all'
  offered: () => eq(customers.archived, false),
  toItem: (row) => ({ value: row.id, label: row.name }),
})
```

The list response is `{ data, nextCursor, totalItems?, extra? }`, the request is `?cursor=&limit=&sortBy=&sortOrder=&search=` and the filter keys. The default
page size is 50 (the `limit` setting), more than 200 is a 400. `totalItems` and `extra` come only on the first page; `countable: false` means do not
count at all. If you need your own checks before the query (404 by `:id`, preparing the viewer), use `runList({ query, user }, options)` inside your own
endpoint. If another service builds the page, use `parseListQuery(query, options)`, `encodeCursor`, `decodeCursor`: the cursor format is
`base64url(JSON({ k, o, s, t, v: 1 }))`.

- **Name the columns of the answer.** `...getColumns(users)` in a `select`, a relation without `columns` (`with: { manager: true }`) and a bare `.returning()` hand out
  the whole row, and the next private column of the table goes to everybody who reads the list.
- **Your `fetch` must add the cursor columns** — put `...ctx.columns` in the select. Forget it and you get an error on the very first page. They do not get into the response.
- **Rows are reworked or completed by a second query** — return `{ keys, rows }`: `keys = await db.select(ctx.columns)…` with the order and
  `limit(ctx.take)`, `rows` however you like. The package does the cursor and the trimming by `keys`, and puts the rows into the order of `keys`, matching them by the field with the same name as the id has in
  the table (`id`). There may be several rows per key.
- **Who is asking: `ctx.user` and `ctx.session`**, in `scope` too: decide "what may be done with this row" in `fetch`, for example
  `peoplePolicy.can(ctx, row, 'ban')` ([docs/people.md](people.md#endpoint-and-button)). In `runList` there is no session in `ctx`: `event.context` is at hand there.
- `ctx.where(…)` is the permissions, the cursor position and your conditions; `ctx.countWhere(…)` is the same without the cursor. A condition not passed through them does not
  take the permissions into account.
- **A `scope` that returns `undefined` means a 403 refusal**, not "everything is visible".
- **Empty values are determined from `column.notNull`.** For `NOT NULL` the package compares `(колонка, id) < (…)` and does not write `nulls …`: an ordinary
  `(колонка, id)` index will do. In a column with `NULL` the empty values are always at the end: descending order needs a `desc nulls last` index, and distant pages read the index from
  the beginning — sort large lists by `NOT NULL`.
- A column from another table must state `nullable`: behind a `LEFT JOIN` its `notNull` lies.
- **A time column needs `precision: 3`**, otherwise there is an error at declaration: the cursor stores milliseconds, and rows with microseconds would be lost.
- `numeric` and `bigint` that drizzle returns as a number (`mode: 'number'`, a custom type) are taken into the cursor by the package as the database's text: the far digits are not
  lost. A `bigint` id in `number` mode beyond 2^53 is an error on the very first page that has a continuation: `mode: 'bigint'` or `'string'` is needed.
- Sorting by a subquery or an aggregate is `{ strategy: 'offset' }` (deeper than `maxDepth`, 10 000 by default, is a 400). Without `column` the order
  must be built in your `fetch`: `.orderBy(мой_порядок, ...ctx.orderBy)`, and `ctx.orderBy` then holds only the tie-breaker by id.
- Numbered pages are `mode: 'page'`: the request is `?page=`, the response `{ data, page, limit, lastPage, totalItems, extra? }`, `totalItems` is required.
  This is an offset too, and the depth limit applies: 10 000 by default (with 50 rows, pages up to the 201st open), further is a 400 `TOO_DEEP`.
  If you need deeper, set `maxDepth` on the sort: `{ column: orders.createdAt, maxDepth: 100_000 }`. `lastPage` is the last page that can be opened:
  build the "to the end" button on it.
- A malformed request (a repeated key, `limit=abc`, a date not in `YYYY-MM-DD`, a number beyond `int4`) is a 400 `INVALID_QUERY`. Someone else's, broken or old cursor gives
  the first page.
- Filters: `enumArray`, `idArray(column?)`, `boolArray`, `intFilter({ min?, max? })`, `dateRange(prefix?)`. Take the id of a numeric or `uuid` column
  with the column: `idArray()` without it lets `abc` through, and Postgres answers with a 500. `?status=` is `[]`, and `inArray` with an empty list finds
  nothing: check the length.
- `dateRangeWhere(column, { from, to, kind })`: `kind` is required. `'date'` is a date without time; `{ moment: 'Europe/Berlin' }` is the days of the company's
  zone; `{ moment: (ctx) => zone }` with a third argument `ctx` is the person's zone. An invalid zone means UTC. The `to` day is included in full. A `Date`
  instead of a string means ready-made moment bounds `[from, to)`, only for a time column with `kind: { moment }`. On a `date` column and with
  `kind: 'date'` it is an error: a moment from another zone would become the neighboring day. There, pass `YYYY-MM-DD` days (for a preset, `presetDays`).
- `dateRangeWhere` applies a single end too. After the first click the Nuxt UI calendar returns `{ start, end: undefined }`: if such a
  filter is not yet shown on the screen, do not send it until both ends are there.
- `searchWhere(text, columns)` and `containsPattern(text)`: `%`, `_` and `\` are ordinary characters.
- Select: `?search=&limit=&selectedIds=`, the response is `{ value, label }[]`. `scope` applies to the list and to what is selected by id, `offered` only to the
  list: a dismissed employee is visible in an old record but is not offered. `selectedIds` alone gives only the selected; with `search`, the selected come ahead of
  the found. `value` is the id. `limit` is from 1 to 200, 20 by default; the order is by the first `search` column or `orderBy`. Your own address parameters are
  `filters` (a zod schema), they are in `ctx.filters`; the route is in `ctx.event`. Without `ability` the list is open to anyone signed in.
- If you have your own endpoint wrapper, use `runSelect({ query, user }, options)`: the same settings without `ability`, `ctx` has `user` and `filters`, no `event`. You check sign-in and
  permission before the call.
- If another service does the filtering, `dayBounds({ from, to }, zone)` returns the days as moments `[from, to)`: `{ from?: Date, to?: Date }`, by the same rules.
- Not a table (`DISTINCT`, someone else's service) — `defineSelectHandler({ load({ search, limit, ctx }), byIds(ids, ctx), toItem })`: you check the permissions in both
  yourself, `ids` are the strings from the address.
