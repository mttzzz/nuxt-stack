import { afterAll, beforeEach, describe, expect, test } from 'bun:test'

import { eq, inArray, sql } from 'drizzle-orm'
import {
  pgTable,
  integer,
  text,
  uuid,
  boolean,
  numeric,
  real,
  doublePrecision,
  bigint,
  date,
  pgEnum,
  customType,
} from 'drizzle-orm/pg-core'

import {
  decodeCursor,
  encodeCursor,
  type ListContext,
  runList,
  type Scope,
  type SortColumn,
} from '../../src/lists/index.ts'
import { clients, openListsDatabase, partners } from './database.ts'

/* Листание на настоящем Postgres: склеенные страницы обязаны дать ровно то, что даёт один запрос с тем же порядком. */

const database = await openListsDatabase(86)
const { db } = database
afterAll(() => database.client.end())
beforeEach(() => database.reset())

const user = { id: 'me', permissions: [] }

const sort = {
  name: { column: clients.name },
  nickname: { column: clients.nickname },
  createdAt: { column: clients.createdAt },
  closedAt: { column: clients.closedAt },
  seenAt: { column: clients.seenAt },
  partner: { column: partners.name, nullable: true },
  id: { column: clients.id },
} satisfies Record<string, SortColumn>

type SortKey = keyof typeof sort

type Context = ListContext<Record<string, never>, SortKey>

const rowsOf = (context: Context) =>
  db
    .select({ ...context.columns, id: clients.id, name: clients.name, nickname: clients.nickname })
    .from(clients)
    .leftJoin(partners, eq(partners.id, clients.partnerId))
    .where(context.where())
    .orderBy(...context.orderBy)
    .limit(context.take)

const options = {
  id: clients.id,
  sort,
  defaultSort: { sortBy: 'createdAt' as const, sortOrder: 'desc' as const },
  fetch: rowsOf,
}

type Query = Record<string, string>

/** Листает до конца, как вкладка: курсор из прошлого ответа. Бесконечный круг — падение, а не зависание. */
async function pages(
  load: (query: Query) => Promise<{ data: { id: number }[]; nextCursor: string | null }>,
  query: Query,
): Promise<number[]> {
  const ids: number[] = []
  let cursor: string | null = null
  for (let step = 0; step < 100; step += 1) {
    /* oxlint-disable-next-line no-await-in-loop -- курсор следующей страницы даёт только предыдущая */
    const page = await load(cursor === null ? query : { ...query, cursor })
    ids.push(...page.data.map((row) => row.id))
    cursor = page.nextCursor
    if (cursor === null) return ids
  }
  throw new Error('список не кончается')
}

const all = (query: Query) => pages((next) => runList({ query: next, user }, options), query)

const expected = (order: string) =>
  database.ids(`select c.id from lists_clients c left join lists_partners p on p.id = c.partner_id order by ${order}`)

const ORDERS: [SortKey, string, string][] = [
  ['name', 'c.name asc, c.id asc', 'c.name desc, c.id desc'],
  ['nickname', 'c.nickname asc nulls last, c.id asc', 'c.nickname desc nulls last, c.id desc'],
  ['createdAt', 'c.created_at asc, c.id asc', 'c.created_at desc, c.id desc'],
  ['closedAt', 'c.closed_at asc nulls last, c.id asc', 'c.closed_at desc nulls last, c.id desc'],
  ['seenAt', 'c.seen_at asc nulls last, c.id asc', 'c.seen_at desc nulls last, c.id desc'],
  ['partner', 'p.name asc nulls last, c.id asc', 'p.name desc nulls last, c.id desc'],
  ['id', 'c.id asc', 'c.id desc'],
]

describe.each(ORDERS)('сортировка %s', (sortBy, ascending, descending) => {
  /* Размер 1 ставит границу страницы после каждой строки: и внутри равных, и на стыке с NULL. */
  test.each([1, 3, 8])('страницами по %i каждая строка ровно один раз и в порядке базы', async (limit) => {
    const query = { sortBy, limit: String(limit) }
    expect(await all({ ...query, sortOrder: 'asc' })).toEqual(await expected(ascending))
    expect(await all({ ...query, sortOrder: 'desc' })).toEqual(await expected(descending))
  })
})

const insert = (id: number, nickname: string | null, at: string) =>
  database.client`insert into lists_clients (id, owner_id, name, nickname, archived, created_at)
    values (${id}, 'me', 'имя 2', ${nickname}, false, ${at})`

describe('вставки посреди листания', () => {
  test.each([
    ['createdAt', 'desc'],
    ['createdAt', 'asc'],
    ['nickname', 'desc'],
    ['nickname', 'asc'],
  ])('%s %s: прежние строки — по одному разу, новые не двоятся', async (sortBy, sortOrder) => {
    const query = { sortBy, sortOrder, limit: '5' }
    const before = await all(query)
    let step = 0
    const seen = await pages(async (next) => {
      const page = await runList({ query: next, user }, options)
      step += 1
      if (step === 2) {
        await insert(1000, null, '2020-01-01Z')
        await insert(1001, 'ник 0', '2030-01-01Z')
        await insert(1002, 'ник 9', '2026-03-01 00:00:02.007Z')
      }
      return page
    }, query)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.filter((id) => id < 1000)).toEqual(before)
  })
})

/** Первый шаг берёт ключи в порядке списка, второй — строки, как получится. */
const twoStep =
  <TRow extends object>(rows: (ids: number[]) => Promise<TRow[]>) =>
  (query: Query) =>
    runList(
      { query, user },
      {
        ...options,
        fetch: async (context) => {
          const keys = await db
            .select(context.columns)
            .from(clients)
            .leftJoin(partners, eq(partners.id, clients.partnerId))
            .where(context.where())
            .orderBy(...context.orderBy)
            .limit(context.take)
          return { keys, rows: await rows(keys.map((key) => key.cursorId)) }
        },
      },
    )

const shuffled = (ids: number[]) =>
  db
    .select({ id: clients.id, label: clients.name })
    .from(clients)
    .where(inArray(clients.id, ids))
    .orderBy(sql`random()`)

const without44 = async (ids: number[]) => {
  const rows = await shuffled(ids)
  return rows.filter((row) => row.id !== 44)
}

const inParts = async (ids: number[]) => {
  const rows = await shuffled(ids)
  return rows.flatMap(({ id }) => [
    { id, part: 1 },
    { id, part: 2 },
  ])
}

const nameless = async (ids: number[]) => {
  const rows = await shuffled(ids)
  return rows.map(({ label }) => ({ label }))
}

describe('выборка в два шага', () => {
  test.each(['nickname', 'createdAt', 'partner'])(
    '%s: порядок задают keys, строки приходят вразнобой — ничего не теряется',
    async (sortBy) => {
      const order = ORDERS.find(([key]) => key === sortBy)?.[2] ?? ''
      expect(await pages(twoStep(shuffled), { sortBy, sortOrder: 'desc', limit: '4' })).toEqual(await expected(order))
    },
  )

  test('строку, пропавшую между шагами, страница пропускает, а листание идёт дальше', async () => {
    const full = await expected('c.id desc')
    expect(await pages(twoStep(without44), { sortBy: 'id', sortOrder: 'desc', limit: '4' })).toEqual(
      full.filter((id) => id !== 44),
    )
  })

  test('на ключ несколько строк: группа не рвётся и стоит на месте ключа', async () => {
    const page = await twoStep(inParts)({ sortBy: 'id', sortOrder: 'desc', limit: '2' })
    expect(page.data).toMatchObject([
      { id: 47, part: 1 },
      { id: 47, part: 2 },
      { id: 46, part: 1 },
      { id: 46, part: 2 },
    ])
  })

  test('строки без id не расставить — громкая ошибка', async () => {
    await expect(twoStep(nameless)({ limit: '2' })).rejects.toThrow('должны нести поле «id»')
  })
})

/** План того самого запроса, который собрал пакет для второй страницы. */
async function plan(sortOrder: string): Promise<string> {
  await database.client.unsafe(`
    insert into lists_clients (id, owner_id, name, archived, created_at)
      select i, 'me', 'имя ' || i, false, timestamptz '2025-01-01' + (i / 8 || ' minutes')::interval from generate_series(100, 20100) i;
    analyze lists_clients`)
  const queries: { sql: string; params: unknown[] }[] = []
  const load = (cursor?: string) =>
    runList(
      { query: { sortBy: 'createdAt', sortOrder, limit: '20', ...(cursor && { cursor }) }, user },
      {
        ...options,
        fetch: async (context) => {
          const rows = db
            .select({ ...context.columns, id: clients.id })
            .from(clients)
            .where(context.where())
            .orderBy(...context.orderBy)
            .limit(context.take)
          queries.push(rows.toSQL())
          return rows
        },
      },
    )
  const first = await load()
  await load(first.nextCursor ?? '')
  const second = queries.at(-1)
  const lines = await database.client.unsafe<{ 'QUERY PLAN': string }[]>(
    `explain ${second?.sql ?? ''}`,
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- параметры того же запроса */
    second?.params as string[],
  )
  return lines.map((line) => line['QUERY PLAN']).join('\n')
}

describe('индекс', () => {
  test.each(['asc', 'desc'])('NOT NULL, %s: обычный индекс (колонка, id) начинает с места курсора', async (order) => {
    const lines = await plan(order)
    expect(lines).toMatch(/Index (?:Only )?Scan(?: Backward)? using lists_clients_created/u)
    expect(lines).toMatch(/Index Cond: \(ROW\(created_at, id\) [<>] ROW/u)
    expect(lines).not.toContain('Sort')
  })
})

describe('курсор строит пакет', () => {
  test('колонки курсора в ответ не попадают', async () => {
    const { data } = await runList({ query: { limit: '1' }, user }, options)
    expect(Object.keys(data[0] ?? {})).toEqual(['id', 'name', 'nickname'])
  })

  test('в курсоре значение из базы, а не то, что проект нарисовал вместо NULL', async () => {
    const page = await runList(
      { query: { sortBy: 'partner', sortOrder: 'desc', limit: '40' }, user },
      {
        ...options,
        fetch: async (context) => {
          const rows = await rowsOf(context)
          return rows.map((row) => Object.assign(row, { partnerName: '' }))
        },
      },
    )
    expect(decodeCursor(page.nextCursor ?? '', 'partner', 'desc')?.s).toBeNull()
  })

  test('fetch забыл колонки курсора — ошибка на первой же странице, даже когда строк мало', async () => {
    const forgot = runList(
      { query: {}, user },
      { ...options, fetch: async () => db.select({ id: clients.id }).from(clients).limit(2) },
    )
    await expect(forgot).rejects.toThrow('не добавил колонки курсора')
  })

  test('обещанной без NULL колонке пришёл NULL — ошибка, а не список по кругу', async () => {
    const lying = runList(
      { query: { sortBy: 'partner', sortOrder: 'asc', limit: '40' }, user },
      { ...options, sort: { ...sort, partner: { column: partners.name, nullable: false } } },
    )
    await expect(lying).rejects.toThrow('nullable: true')
  })

  test.each([
    ['createdAt: не дата', 'createdAt', 'вчера', '1'],
    ['createdAt: 30 февраля', 'createdAt', '2026-02-30T00:00:00.000Z', '1'],
    ['createdAt: число', 'createdAt', 5, '1'],
    ['createdAt: NULL у NOT NULL', 'createdAt', null, '1'],
    ['name: NUL', 'name', 'a\u0000b', '1'],
    ['name: не строка', 'name', true, '1'],
    ['id не число', 'name', 'имя 1', 'abc'],
    ['id за пределом int4', 'name', 'имя 1', '2147483648'],
  ])('чужое значение в курсоре (%s) — первая страница, а не 500', async (_case, sortBy, s, t) => {
    const cursor = encodeCursor({ k: sortBy, o: 'desc', s, t })
    const first = await runList({ query: { sortBy, limit: '3' }, user }, options)
    expect(await runList({ query: { sortBy, limit: '3', cursor }, user }, options)).toEqual(first)
  })

  test('курсор другой сортировки — первая страница', async () => {
    const byName = await runList({ query: { sortBy: 'name', limit: '3' }, user }, options)
    const byDate = await runList({ query: { sortBy: 'createdAt', limit: '3' }, user }, options)
    const moved = await runList(
      { query: { sortBy: 'createdAt', limit: '3', cursor: byName.nextCursor }, user },
      options,
    )
    expect(moved).toEqual(byDate)
  })
})

const resetKinds = () =>
  database.client.unsafe(`
    drop table if exists lists_kinds; drop type if exists lists_mood;
    create type lists_mood as enum ('calm', 'busy', 'done');
    create table lists_kinds (id uuid primary key, flag boolean not null, price numeric(20,4) not null, ratio real not null,
      exact double precision not null, huge bigint not null, day date not null, moment date not null, mood lists_mood not null,
      cost numeric(20,2) not null, label text not null, size int not null, amount numeric(30,10) not null, big53 bigint not null,
      sum numeric(12,2) not null, tag text not null);
    insert into lists_kinds select ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, i % 2 = 0, i / 7.0, (i % 4) / 3.0,
      (i % 4) / 3.0::float8, 9007199254740993 + i % 3, date '2026-01-01' + i % 4, date '2026-01-01' + i % 4,
      (array['calm', 'busy', 'done'])[1 + i % 3]::lists_mood, (i % 5) * 1.1, 'строка ' || (i % 3), i % 3,
      100000000 + (1 + i % 4) * 0.0000000001, 9007199254740993 + i % 3, (i % 5) * 1234567.89, 'метка ' || (i % 3)
    from generate_series(1, 11) i`)

/* Каждый вид колонки: то, что пакет кладёт в курсор, он же обязан принять обратно — иначе список идёт по кругу. */
describe('виды колонок', () => {
  const mood = pgEnum('lists_mood', ['calm', 'busy', 'done'])
  const money = customType<{ data: { cents: number }; driverData: string }>({
    dataType: () => 'numeric(20,2)',
    fromDriver: (value) => ({ cents: Math.round(Number(value) * 100) }),
    toDriver: ({ cents }) => (cents / 100).toFixed(2),
  })
  const tagged = customType<{ data: { tag: string }; driverData: string }>({
    dataType: () => 'text',
    fromDriver: (value) => ({ tag: value }),
    toDriver: ({ tag }) => tag,
  })
  const kinds = pgTable('lists_kinds', {
    id: uuid().primaryKey(),
    flag: boolean().notNull(),
    price: numeric({ precision: 20, scale: 4 }).notNull(),
    ratio: real().notNull(),
    exact: doublePrecision().notNull(),
    huge: bigint({ mode: 'bigint' }).notNull(),
    day: date().notNull(),
    moment: date({ mode: 'date' }).notNull(),
    mood: mood().notNull(),
    cost: money().notNull(),
    label: text().notNull(),
    size: integer().notNull(),
    /* В режиме number drizzle отдаёт число, в котором дальних цифр уже нет. */
    amount: numeric({ precision: 30, scale: 10, mode: 'number' }).notNull(),
    big53: bigint({ mode: 'number' }).notNull(),
    sum: numeric({ precision: 12, scale: 2, mode: 'number' }).notNull(),
    tag: tagged().notNull(),
  })

  type Key = keyof typeof kinds.$inferSelect

  const load = (key: Key, cursor: string | null) =>
    runList(
      { query: cursor === null ? { limit: '2' } : { limit: '2', cursor }, user },
      {
        id: kinds.id,
        sort: { [key]: { column: kinds[key] } },
        defaultSort: { sortBy: key, sortOrder: 'asc' },
        fetch: async (context) =>
          db
            .select({ ...context.columns, id: kinds.id })
            .from(kinds)
            .where(context.where())
            .orderBy(...context.orderBy)
            .limit(context.take),
      },
    )

  /* Второе значение — то, что Postgres для этой колонки не примет. */
  const CASES: [Key, string | number][] = [
    ['flag', 'x'],
    ['price', 'x'],
    ['ratio', 1e39],
    ['exact', 'x'],
    ['huge', '9223372036854775808'],
    ['day', '2026-02-30'],
    ['moment', 'x'],
    ['mood', 'x'],
    ['cost', 'x'],
    ['label', 'a\u0000'],
    ['size', 2_147_483_648],
    ['amount', 'x'],
    ['big53', '9223372036854775808'],
    ['sum', 'x'],
    ['tag', 'a\u0000'],
    ['id', 'x'],
  ]

  test.each(['amount', 'big53', 'sum'] as const)('%s по убыванию: ничего не теряется', async (key) => {
    await resetKinds()
    const collected: string[] = []
    let cursor: string | null = null
    do {
      /* oxlint-disable-next-line no-await-in-loop -- курсор следующей страницы даёт только предыдущая */
      const page: { data: { id: string }[]; nextCursor: string | null } = await runList(
        { query: { limit: '2', sortOrder: 'desc', ...(cursor !== null && { cursor }) }, user },
        {
          id: kinds.id,
          sort: { [key]: { column: kinds[key] } },
          defaultSort: { sortBy: key, sortOrder: 'asc' },
          fetch: async (context) =>
            db
              .select({ ...context.columns, id: kinds.id })
              .from(kinds)
              .where(context.where())
              .orderBy(...context.orderBy)
              .limit(context.take),
        },
      )
      collected.push(...page.data.map((row) => row.id))
      cursor = page.nextCursor
    } while (cursor !== null && collected.length < 30)
    const rows = await database.client.unsafe<{ id: string }[]>(
      `select id from lists_kinds order by ${kinds[key].name} desc, id desc`,
    )
    expect(collected).toEqual(rows.map((row) => row.id))
  })

  test('id bigint в режиме number: в пределах 2^53 листается, дальше — ошибка, а не потерянные строки', async () => {
    const big = pgTable('lists_bigids', { id: bigint({ mode: 'number' }).primaryKey() })
    const walk = async (from: string) => {
      await database.client.unsafe(`
        drop table if exists lists_bigids; create table lists_bigids (id bigint primary key);
        insert into lists_bigids select ${from} + i from generate_series(0, 4) i`)
      return runList(
        { query: { limit: '2' }, user },
        {
          id: big.id,
          sort: { id: { column: big.id } },
          defaultSort: { sortBy: 'id', sortOrder: 'asc' },
          fetch: async (context) =>
            db
              .select({ ...context.columns, id: big.id })
              .from(big)
              .where(context.where())
              .orderBy(...context.orderBy)
              .limit(context.take),
        },
      )
    }
    expect(decodeCursor((await walk('9007199254740000')).nextCursor ?? '', 'id', 'asc')?.t).toBe('9007199254740001')
    await expect(walk('9007199254740993')).rejects.toThrow("mode: 'bigint'")
  })

  test.each(CASES)('%s: листается до конца; чужое значение — первая страница', async (key, foreign) => {
    await resetKinds()
    const collected: string[] = []
    let cursor: string | null = null
    do {
      /* oxlint-disable-next-line no-await-in-loop -- курсор следующей страницы даёт только предыдущая */
      const page: { data: { id: string }[]; nextCursor: string | null } = await load(key, cursor)
      collected.push(...page.data.map((row) => row.id))
      cursor = page.nextCursor
    } while (cursor !== null && collected.length < 30)
    const rows = await database.client.unsafe<{ id: string }[]>(
      `select id from lists_kinds order by ${kinds[key].name} asc, id asc`,
    )
    expect(collected).toEqual(rows.map((row) => row.id))

    const forged = encodeCursor({ k: key, o: 'asc', s: foreign, t: collected[0] ?? '' })
    expect(await load(key, forged)).toEqual(await load(key, null))
  })
})

describe('offset', () => {
  /* Число соседей по прозвищу: выражение, курсором по значению его не пролистать. */
  const peers = sql`count(*) over (partition by ${clients.nickname})`
  const offsetOptions = {
    id: clients.id,
    sort: { peers: { strategy: 'offset' as const, maxDepth: 20 } },
    defaultSort: { sortBy: 'peers' as const, sortOrder: 'desc' as const },
    fetch: async (context: ListContext<Record<string, never>, 'peers'>) =>
      db
        .select({ id: clients.id })
        .from(clients)
        .where(context.where())
        .orderBy(sql`${peers} desc`, ...context.orderBy)
        .limit(context.take)
        .offset(context.skip),
  }
  const load = (query: Query) => runList({ query, user }, offsetOptions)

  test('порядок строит fetch, пакет добивает по id и ведёт смещение', async () => {
    const full = await expected('count(*) over (partition by c.nickname) desc, c.id desc')
    const first = await load({ limit: '10' })
    const second = await load({ limit: '10', cursor: first.nextCursor ?? '' })
    expect([...first.data, ...second.data].map((row) => row.id)).toEqual(full.slice(0, 20))
    expect(Object.keys(first.data[0] ?? {})).toEqual(['id'])
    expect(decodeCursor(second.nextCursor ?? '', 'peers', 'desc')).toMatchObject({ s: null, t: '20' })
  })

  test('глубже предела — отказ 400, а не запрос в базу', async () => {
    const cursor = encodeCursor({ k: 'peers', o: 'desc', s: null, t: '21' })
    await expect(load({ cursor })).rejects.toMatchObject({ status: 400, data: { code: 'TOO_DEEP' } })
  })

  test.each([
    ['отрицательное', null, '-1'],
    ['не число', null, 'abc'],
    ['курсор по значению', 'ник 1', '7'],
  ])('чужое смещение (%s) — первая страница', async (_case, s, t) => {
    const cursor = encodeCursor({ k: 'peers', o: 'desc', s, t })
    expect(await load({ cursor, limit: '2' })).toEqual(await load({ limit: '2' }))
  })
})

const withTotals = async (context: Context) => ({
  rows: await rowsOf(context).offset(context.skip),
  totalItems: await db.$count(clients, context.countWhere()),
  extra: { asked: context.withTotal },
})
const counted = (countable?: boolean) => (query: Query) =>
  runList({ query, user }, { ...options, countable, fetch: withTotals })
const numbered = (query: Query) => runList({ query, user }, { ...options, mode: 'page', fetch: withTotals })
const shallow = (query: Query) =>
  runList(
    { query, user },
    { ...options, sort: { createdAt: { column: clients.createdAt, maxDepth: 20 } }, mode: 'page', fetch: withTotals },
  )

describe('итоги и extra', () => {
  test('курсорный список считает только первую страницу', async () => {
    const first = await counted()({ limit: '10' })
    expect(first).toMatchObject({ totalItems: 47, extra: { asked: true } })
    const second = await counted()({ limit: '10', cursor: first.nextCursor ?? '' })
    expect(second.totalItems).toBeUndefined()
    expect(second.extra).toBeUndefined()
  })

  test('countable: false — считать не просят и в ответе итога нет', async () => {
    const page = await counted(false)({ limit: '10' })
    expect(page.totalItems).toBeUndefined()
    expect(page.extra).toEqual({ asked: false })
  })

  test('режим page: номер страницы, размер и итог на каждой, курсора нет', async () => {
    const full = await expected('c.created_at desc, c.id desc')
    const fifth = await numbered({ limit: '10', page: '5' })
    expect(fifth).toEqual({
      data: fifth.data,
      page: 5,
      limit: 10,
      lastPage: 5,
      totalItems: 47,
      extra: { asked: true },
    })
    expect(fifth.data.map((row) => row.id)).toEqual(full.slice(40))
    expect((await numbered({ limit: '10', page: '2' })).data.map((row) => row.id)).toEqual(full.slice(10, 20))
  })

  test('режим page: дальше предела глубины — 400', async () => {
    await expect(numbered({ limit: '200', page: '52' })).rejects.toMatchObject({
      status: 400,
      data: { code: 'TOO_DEEP' },
    })
  })

  test('режим page: maxDepth сортировки задаёт предел, а lastPage называет последнюю открываемую', async () => {
    expect(await shallow({ limit: '10' })).toMatchObject({ totalItems: 47, lastPage: 3 })
    expect((await shallow({ limit: '10', page: '3' })).data).toHaveLength(10)
    await expect(shallow({ limit: '10', page: '4' })).rejects.toMatchObject({ data: { code: 'TOO_DEEP' } })
    expect(await numbered({ limit: '10' })).toMatchObject({ lastPage: 5 })
    expect(await numbered({ limit: '200' })).toMatchObject({ lastPage: 1 })
  })
})

const scoped = (scope: () => Scope) => (query: Query) =>
  runList(
    { query, user },
    {
      ...options,
      scope,
      fetch: async (context) => ({
        rows: await rowsOf(context),
        totalItems: await db.$count(clients, context.countWhere()),
      }),
    },
  )

describe('чьи строки', () => {
  test('условие действует на каждую страницу и на счётчик', async () => {
    const mine = scoped(() => eq(clients.ownerId, 'me'))
    const full = await database.ids(
      `select id from lists_clients where owner_id = 'me' order by created_at desc, id desc`,
    )
    expect(await pages(mine, { limit: '4' })).toEqual(full)
    expect((await mine({ limit: '4' })).totalItems).toBe(full.length)
  })

  test("'all' — все строки", async () => {
    expect((await scoped(() => 'all')({})).totalItems).toBe(47)
  })

  test('undefined — отказ 403, а не все строки', async () => {
    await expect(scoped(() => undefined)({})).rejects.toMatchObject({ status: 403, data: { code: 'FORBIDDEN' } })
  })
})
