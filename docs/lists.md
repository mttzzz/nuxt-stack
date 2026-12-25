# Списки на сервере

`/lists` — курсорная и постраничная выдача, фильтры из адреса и варианты для селектов поверх `drizzle-orm` (Postgres) и `zod`. Ручки стоят на
обёртках `/access/server`: вход и право проверяются там же.

```ts
// server/api/orders.get.ts
import { dateRange, dateRangeWhere, defineListHandler, enumArray, idArray, searchWhere } from '@mttzzz/nuxt-stack/lists'

export default defineListHandler(viewOrders, {
  id: orders.id,
  sort: {
    createdAt: { column: orders.createdAt },
    customer: { column: customers.name, nullable: true }, // колонка из LEFT JOIN
  },
  defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  filters: z.object({
    status: enumArray(orders.status.enumValues).optional(),
    customerId: idArray(customers.id).optional(),
    ...dateRange('created').shape, // createdFrom и createdTo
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
  scope: ({ user }) => eq(customers.ownerId, user.id), // или 'all'
  offered: () => eq(customers.archived, false),
  toItem: (row) => ({ value: row.id, label: row.name }),
})
```

Ответ списка — `{ data, nextCursor, totalItems?, extra? }`, запрос — `?cursor=&limit=&sortBy=&sortOrder=&search=` и ключи фильтров. Размер
страницы по умолчанию 50 (`limit` настройки), больше 200 — 400. `totalItems` и `extra` — только на первой странице; `countable: false` — не
считать вовсе. До выборки нужны свои проверки (404 по `:id`, подготовка смотрящего) — `runList({ query, user }, options)` внутри своей
ручки. Страницу строит другой сервис — `parseListQuery(query, options)`, `encodeCursor`, `decodeCursor`: формат курсора
`base64url(JSON({ k, o, s, t, v: 1 }))`.

- **Name the columns of the answer.** `...getColumns(users)` in a `select`, a relation without `columns` (`with: { manager: true }`) and a bare `.returning()` hand out
  the whole row, and the next private column of the table goes to everybody who reads the list.
- **Колонки курсора добавляет `fetch`** — `...ctx.columns` в select. Забыли — ошибка на первой же странице. В ответ они не попадают.
- **Строки переделываются или добираются вторым запросом** — отдайте `{ keys, rows }`: `keys = await db.select(ctx.columns)…` с порядком и
  `limit(ctx.take)`, `rows` — как угодно. Курсор и обрезку пакет делает по `keys`, а строки расставляет по полю с тем же именем, что у id в
  таблице (`id`). Строк на ключ может быть несколько.
- **Кто спрашивает — `ctx.user` и `ctx.session`**, и в `scope` тоже: «что с этой строкой можно» решайте в `fetch`, например
  `peoplePolicy.can(ctx, row, 'ban')` ([docs/people.md](people.md#ручка-и-кнопка)). У `runList` сессии в `ctx` нет: там под рукой `event.context`.
- `ctx.where(…)` — права, место курсора и ваши условия; `ctx.countWhere(…)` — то же без курсора. Условие, не переданное через них, прав не
  учитывает.
- **`scope`, вернувший `undefined`, — отказ 403**, а не «видно всё».
- **Пустые значения берутся из `column.notNull`.** У `NOT NULL` пакет сравнивает `(колонка, id) < (…)` и не пишет `nulls …`: годится обычный
  индекс `(колонка, id)`. У колонки с `NULL` они всегда в конце: для убывания нужен индекс `desc nulls last`, а дальние страницы читают индекс с
  начала — большие списки сортируйте по `NOT NULL`.
- Колонка из другой таблицы обязана сказать `nullable`: за `LEFT JOIN` её `notNull` врёт.
- **Колонке времени нужен `precision: 3`**, иначе ошибка при объявлении: курсор хранит миллисекунды, и строки с микросекундами терялись бы.
- `numeric` и `bigint`, которые drizzle отдаёт числом (`mode: 'number'`, свой тип), пакет берёт в курсор текстом базы: дальние цифры не
  теряются. id `bigint` в режиме `number` за 2^53 — ошибка на первой же странице с продолжением: нужен `mode: 'bigint'` или `'string'`.
- Сортировка по подзапросу или агрегату — `{ strategy: 'offset' }` (глубже `maxDepth`, по умолчанию 10 000, — 400). Без `column` порядок
  строит `fetch`: `.orderBy(мой_порядок, ...ctx.orderBy)`, в `ctx.orderBy` тогда только добивка по id.
- Страницы с номерами — `mode: 'page'`: запрос `?page=`, ответ `{ data, page, limit, lastPage, totalItems, extra? }`, `totalItems` обязателен.
  Это тоже смещение, и предел глубины действует: по умолчанию 10 000 (при 50 строках открываются страницы по 201-ю), дальше — 400 `TOO_DEEP`.
  Нужно глубже — `maxDepth` у сортировки: `{ column: orders.createdAt, maxDepth: 100_000 }`. `lastPage` — последняя открываемая страница:
  кнопку «в конец» стройте по ней.
- Кривой запрос (повторённый ключ, `limit=abc`, дата не `YYYY-MM-DD`, число за `int4`) — 400 `INVALID_QUERY`. Чужой, битый или старый курсор —
  первая страница.
- Фильтры: `enumArray`, `idArray(column?)`, `boolArray`, `intFilter({ min?, max? })`, `dateRange(prefix?)`. Id числовой колонки или `uuid` берите
  с колонкой: `idArray()` без неё пропустит `abc`, и Postgres ответит 500. `?status=` — это `[]`, а `inArray` с пустым списком не находит
  ничего: проверяйте длину.
- `dateRangeWhere(column, { from, to, kind })`: `kind` обязателен. `'date'` — дата без времени; `{ moment: 'Europe/Berlin' }` — дни зоны
  компании; `{ moment: (ctx) => зона }` с третьим аргументом `ctx` — зона человека. Негодная зона — UTC. День `to` входит целиком. `Date`
  вместо строки — готовые границы моментов `[from, to)`, только для колонки времени с `kind: { moment }`. У колонки `date` и с
  `kind: 'date'` это ошибка: момент чужой зоны стал бы соседним днём. Там передавайте дни `YYYY-MM-DD` (у пресета — `presetDays`).
- `dateRangeWhere` применяет и один конец. Календарь Nuxt UI после первого щелчка отдаёт `{ start, end: undefined }`: если на экране такой
  фильтр ещё не показан, не шлите его, пока нет обоих концов.
- `searchWhere(text, columns)` и `containsPattern(text)`: `%`, `_` и `\` — обычные буквы.
- Селект: `?search=&limit=&selectedIds=`, ответ `{ value, label }[]`. `scope` действует на список и на выбранное по id, `offered` — только на
  список: уволенный в старой записи виден, но не предлагается. Только `selectedIds` — только выбранное, с `search` — выбранное впереди
  найденного. `value` — это id. `limit` от 1 до 200, по умолчанию 20; порядок — по первой колонке `search` или `orderBy`. Свои параметры адреса —
  `filters` (схема zod), они в `ctx.filters`; в `ctx.event` — маршрут. Без `ability` список открыт любому вошедшему.
- Своя обёртка ручки — `runSelect({ query, user }, options)`: те же настройки без `ability`, в `ctx` — `user` и `filters`, `event` нет. Вход и
  право проверяете до вызова.
- Фильтрует другой сервис — `dayBounds({ from, to }, zone)` отдаёт дни моментами `[from, to)`: `{ from?: Date, to?: Date }`, по тем же правилам.
- Не таблица (`DISTINCT`, чужой сервис) — `defineSelectHandler({ load({ search, limit, ctx }), byIds(ids, ctx), toItem })`: права в обоих
  проверяете сами, `ids` — строки из адреса.
