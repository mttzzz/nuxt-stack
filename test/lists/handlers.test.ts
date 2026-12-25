import { afterAll, beforeEach, describe, expect, test } from 'bun:test'

import { asc, desc, eq, sql } from 'drizzle-orm'
import { json, pgTable, text, timestamp, integer } from 'drizzle-orm/pg-core'
import { H3 } from 'nitro/h3'
import { z } from 'zod'

import { permission } from '../../src/access/index.ts'
import { defineSessionPlugin } from '../../src/access/server/index.ts'
import {
  decodeCursor,
  defineListHandler,
  defineSelectHandler,
  encodeCursor,
  enumArray,
  idArray,
  intFilter,
  dateRange,
  dateRangeWhere,
  parseListQuery,
  runList,
  runSelect,
  searchWhere,
} from '../../src/lists/index.ts'
import { clients, openListsDatabase } from './database.ts'

/* Endpoints end to end: what the browser will get. Garbage in the URL is a 400 and never a 500; another
   user's record comes neither in a list nor by id. */

const database = await openListsDatabase(88)
const { db } = database
afterAll(() => database.client.end())
beforeEach(() => database.reset())

const viewClients = permission('viewClients')

/* Who came is taken from the header: `me` with the permission, `stranger` without it, no header means a guest. */
defineSessionPlugin({
  read: async (headers) => {
    const id = headers.get('x-user')
    const permissions = id === 'stranger' ? [] : ['viewClients']
    return {
      headers: new Headers(),
      response:
        id === null
          ? null
          : { user: { id, permissions }, session: { id: 's', token: 't', impersonatedBy: headers.get('x-visitor') } },
    }
  },
})()

async function send(handler: Parameters<H3['all']>[1], query: string, user: string | null = 'me') {
  const app = new H3({ silent: true }).all('/api/x/:owner', handler)
  const headers: Record<string, string> = user === null ? {} : { 'x-user': user }
  const response = await app.fetch(new Request(`http://app.example.com/api/x/me?${query}`, { headers }))
  const body: unknown = await response.json()
  return { status: response.status, body }
}

/* Response bodies are parsed with a schema: this also checks their shape. */
const listBody = z.object({
  data: z.array(z.object({ id: z.number() })),
  nextCursor: z.string().nullable(),
  totalItems: z.number().optional(),
})
const selectBody = z.array(z.object({ value: z.union([z.number(), z.string()]), label: z.string() }))

const values = (body: unknown) => selectBody.parse(body).map((item) => item.value)

const list = defineListHandler(viewClients, {
  id: clients.id,
  sort: { createdAt: { column: clients.createdAt }, name: { column: clients.name } },
  defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  filters: z.object({
    ...dateRange().shape,
    partnerId: idArray(clients.partnerId).optional(),
    min: intFilter().optional(),
    name: enumArray(['имя 1', 'имя 2']).optional(),
    owner: z.string().optional(),
  }),
  scope: ({ user }) => eq(clients.ownerId, user.id),
  fetch: async (context) => {
    const { filters } = context
    const own = [
      searchWhere(context.search, [clients.name, clients.nickname]),
      dateRangeWhere(clients.createdAt, { from: filters.dateFrom, to: filters.dateTo, kind: 'date' }),
    ]
    const rows = await db
      .select({ ...context.columns, id: clients.id, name: clients.name })
      .from(clients)
      .where(context.where(...own))
      .orderBy(...context.orderBy)
      .limit(context.take)
    return { rows, totalItems: await db.$count(clients, context.countWhere(...own)) }
  },
})

describe('ручка списка', () => {
  test('страница, курсор и итог; следующая страница — по курсору из ответа', async () => {
    const first = await send(list, 'limit=3')
    expect(first.status).toBe(200)
    expect(first.body).toEqual({
      data: [
        { id: 47, name: 'имя 2' },
        { id: 46, name: 'имя 1' },
        { id: 45, name: 'имя 0' },
      ],
      nextCursor: expect.any(String),
      totalItems: 40,
    })
    const second = listBody.parse(
      (await send(list, `limit=3&cursor=${listBody.parse(first.body).nextCursor ?? ''}`)).body,
    )
    expect(second.data.map((row) => row.id)).toEqual([44, 43, 41])
    expect(second.totalItems).toBeUndefined()
  })

  test('чьими глазами смотрят, знают и scope, и fetch: без этого строке не скажешь, что с ней можно', async () => {
    const seen: (string | null)[] = []
    const visited = defineListHandler(viewClients, {
      id: clients.id,
      sort: { createdAt: { column: clients.createdAt } },
      defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
      scope: ({ session }) => {
        seen.push(session.impersonatedBy)
        return 'all'
      },
      fetch: async ({ session }) => {
        seen.push(session.impersonatedBy)
        return []
      },
    })
    const app = new H3({ silent: true }).all('/', visited)
    await app.request('/', { headers: { 'x-user': 'me', 'x-visitor': 'boss' } })
    await app.request('/', { headers: { 'x-user': 'me' } })
    expect(seen).toEqual(['boss', 'boss', null, null])
  })

  test('гостю 401, без права 403', async () => {
    expect((await send(list, '', null)).status).toBe(401)
    expect((await send(list, '', 'stranger')).status).toBe(403)
  })

  test.each([
    'limit=abc',
    'limit=0',
    'limit=201',
    'limit=1e2',
    'limit=1&limit=2',
    'sortBy=name&sortBy=createdAt',
    'sortOrder=up',
    'sortOrder=asc&sortOrder=asc',
    'search=a&search=b',
    'search=%00',
    'cursor=a&cursor=b',
    'owner=%00',
    'name=%00',
    'name=%D0%B8%D0%BC%D1%8F%209',
    'dateFrom=2026-02-30',
    'dateFrom=01.02.2026',
    'dateTo=2026-02-01T00:00:00Z',
    'dateTo=2026-01-01&dateTo=2026-01-02',
    'min=abc',
    'min=2147483648',
    'min=1&min=2',
    'partnerId=abc',
    'partnerId=2147483648',
    'partnerId=1,abc',
  ])('%s — 400 с меткой, а не 500', async (query) => {
    const { status, body } = await send(list, query)
    expect(status).toBe(400)
    expect(body).toMatchObject({ data: { code: 'INVALID_QUERY' } })
  })

  test('чужой ключ, неизвестная сортировка и битый курсор — первая страница', async () => {
    const first = await send(list, 'limit=2')
    const extras = ['utm=1', 'sortBy=gone', 'sortBy=__proto__', '__proto__=1', 'cursor=%%%', 'cursor=', 'search=%20']
    const answers = await Promise.all(extras.map((extra) => send(list, `limit=2&${extra}`)))
    expect(answers).toEqual(extras.map(() => first))
  })

  test('курсор с чужими значениями не роняет ручку', async () => {
    const foreign = ['x', '2026-01-01T00:00:00.000Z', '2147483648', '', "1' or '1", '\u0000', 1e30, true, null]
    const cursors = foreign.flatMap((s) =>
      ['x', '2147483648', '1'].map((t) => encodeCursor({ k: 'createdAt', o: 'desc', s, t })),
    )
    const answers = await Promise.all(cursors.map((cursor) => send(list, `cursor=${cursor}`)))
    expect(answers.map(({ status }) => status)).toEqual(cursors.map(() => 200))
  })
})

describe('разбор без базы', () => {
  const options = {
    sort: { createdAt: {} },
    defaultSort: { sortBy: 'createdAt' as const, sortOrder: 'desc' as const },
    filters: z.object({ kind: enumArray(['photo', 'video']).optional() }),
    limit: 60,
  }

  test('умолчания и поиск', () => {
    expect(parseListQuery({ search: '  кот  ', kind: ['photo', 'video'], other: '1' }, options)).toEqual({
      sortBy: 'createdAt',
      sortOrder: 'desc',
      limit: 60,
      search: 'кот',
      cursor: null,
      page: 1,
      filters: { kind: ['photo', 'video'] },
    })
  })

  /* Another service reads this format too: key order and base64url are part of the contract. */
  test('курсор: та же строка, что у соседа, при любом порядке ключей на входе', () => {
    const golden = Buffer.from('{"k":"createdAt","o":"desc","s":"2026-01-01T00:00:00.000Z","t":"a1","v":1}').toString(
      'base64url',
    )
    const cursor = { v: 1, t: 'a1', s: '2026-01-01T00:00:00.000Z', o: 'desc', k: 'createdAt' } as const
    expect(encodeCursor(cursor)).toBe(golden)
    expect(parseListQuery({ cursor: golden }, options).cursor).toEqual(cursor)
  })

  test.each([
    ['другая сортировка', { k: 'name', o: 'desc', s: 1, t: 'a', v: 1 }],
    ['другой порядок', { k: 'createdAt', o: 'asc', s: 1, t: 'a', v: 1 }],
    ['другая версия', { k: 'createdAt', o: 'desc', s: 1, t: 'a', v: 2 }],
    ['пустой id', { k: 'createdAt', o: 'desc', s: 1, t: '', v: 1 }],
    ['нет значения', { k: 'createdAt', o: 'desc', t: 'a', v: 1 }],
    ['значение объектом', { k: 'createdAt', o: 'desc', s: {}, t: 'a', v: 1 }],
    ['не объект', 7],
    ['null', null],
  ])('курсор (%s) — нет курсора', (_case, payload) => {
    expect(decodeCursor(Buffer.from(JSON.stringify(payload)).toString('base64url'), 'createdAt', 'desc')).toBeNull()
  })
})

describe('селект', () => {
  const options = {
    db,
    table: clients,
    id: clients.id,
    search: [clients.name, clients.nickname],
    offered: () => eq(clients.archived, false),
    toItem: (row: typeof clients.$inferSelect) => ({ value: row.id, label: row.name }),
  }
  const select = defineSelectHandler({
    ...options,
    scope: ({ user }) => eq(clients.ownerId, user.id),
    orderBy: [desc(clients.id)],
    limit: 4,
  })

  test('список: права, только предлагаемое, свой порядок и размер', async () => {
    const { status, body } = await send(select, '')
    expect(status).toBe(200)
    expect(selectBody.parse(body)[0]).toEqual({ value: 47, label: 'имя 2' })
    expect(values(body)).toEqual([47, 46, 45, 44])
  })

  test('по id: чужая запись не приходит, архивная своя — приходит', async () => {
    /* 6 is another user's record, 10 is the user's own archived record, 999 does not exist. */
    expect(values((await send(select, 'selectedIds=6,10,999')).body)).toEqual([10])
    expect(values((await send(select, 'selectedIds=1&selectedIds=2,1')).body)).toEqual([2, 1])
  })

  test('по id вместе с поиском: выбранное впереди найденного, без повторов и без чужого', async () => {
    const { body } = await send(select, `search=${encodeURIComponent('имя 2')}&selectedIds=10,47,6`)
    expect(values(body)).toEqual([10, 47, 37, 32, 27])
  })

  test.each([
    ['limit=abc', 4],
    ['limit=2&limit=3', 4],
    ['limit=-1', 4],
    ['limit=0', 1],
    ['limit=2', 2],
    ['limit=100000', 37],
  ])('%s — %i строк', async (query, count) => {
    expect((await send(select, query)).body).toHaveLength(count)
  })

  test('поиск буквальный', async () => {
    expect((await send(select, 'search=%25')).body).toEqual([])
  })

  test.each([
    'selectedIds=abc',
    'selectedIds=2147483648',
    'selectedIds=1,abc',
    'selectedIds=1&search=a&selectedIds=abc',
    'search=a&search=b',
    'search=%00',
    'selectedIds=%00',
  ])('%s — 400, а не 500', async (query) => {
    expect((await send(select, query)).status).toBe(400)
  })

  test('порядок по умолчанию — по первой колонке поиска', async () => {
    const byName = defineSelectHandler({ ...options, scope: 'all' })
    const expected = await database.ids('select id from lists_clients where not archived order by name, id limit 20')
    expect(values((await send(byName, '')).body)).toEqual(expected)
  })

  test.each(['', 'selectedIds=1'])('scope вернул undefined — 403 (%s)', async (query) => {
    const closed = defineSelectHandler({ ...options, scope: () => undefined })
    const { status, body } = await send(closed, query)
    expect(status).toBe(403)
    expect(body).toMatchObject({ data: { code: 'FORBIDDEN' } })
  })

  test('с ability — только с правом, без неё — любому вошедшему', async () => {
    const guarded = defineSelectHandler({ ...options, scope: 'all', ability: viewClients })
    const open = defineSelectHandler({ ...options, scope: 'all' })
    expect((await send(guarded, '', 'stranger')).status).toBe(403)
    expect((await send(open, '', 'stranger')).status).toBe(200)
    expect((await send(open, '', null)).status).toBe(401)
  })

  const run = (query: Record<string, string>, id = 'me') =>
    runSelect(
      { query, user: { id, permissions: [] } },
      {
        ...options,
        filters: z.object({ partnerId: idArray(clients.partnerId).optional() }),
        scope: ({ user }) => (user.id === 'nobody' ? undefined : eq(clients.ownerId, user.id)),
        offered: ({ filters }) => (filters.partnerId ? eq(clients.partnerId, filters.partnerId[0] ?? 0) : undefined),
        limit: 4,
      },
    )
  test('runSelect — та же выдача без обёртки: права, выбранное, фильтры и отказы', async () => {
    expect(values(await run({ selectedIds: '6,10,999' }))).toEqual([10])
    expect(values(await run({ partnerId: '2', limit: '200' }))).toEqual(
      await database.ids("select id from lists_clients where owner_id = 'me' and partner_id = 2 order by name, id"),
    )
    expect(await run({})).toHaveLength(4)
    await expect(run({}, 'nobody')).rejects.toMatchObject({ status: 403 })
    await expect(run({ selectedIds: 'abc' })).rejects.toMatchObject({ status: 400 })
  })

  test('своя схема параметров и событие в ctx: маршрут и фильтр решают, чьи записи', async () => {
    const byRoute = defineSelectHandler({
      ...options,
      filters: z.object({ partnerId: idArray(clients.partnerId).optional() }),
      scope: ({ event }) => eq(clients.ownerId, event.context.params?.owner ?? ''),
      offered: ({ filters }) => (filters.partnerId ? eq(clients.partnerId, filters.partnerId[0] ?? 0) : undefined),
    })
    expect(values((await send(byRoute, 'partnerId=2&limit=200')).body)).toEqual(
      await database.ids("select id from lists_clients where owner_id = 'me' and partner_id = 2 order by name, id"),
    )
    expect((await send(byRoute, 'partnerId=abc')).status).toBe(400)
  })

  describe('не таблица', () => {
    const calls: unknown[] = []
    const providers = defineSelectHandler({
      load: async ({ search, limit, ctx }) => {
        calls.push({ search, limit, user: ctx.user.id })
        return ['alpha', 'beta'].filter((name) => name.includes(search ?? '')).slice(0, limit)
      },
      byIds: async (ids) => ids.filter((id) => id === 'gamma'),
      toItem: (name) => ({ value: name, label: name.toUpperCase() }),
    })

    test('список из load, выбранное из byIds — впереди', async () => {
      expect((await send(providers, 'search=%20al%20&limit=5&selectedIds=gamma,delta')).body).toEqual([
        { value: 'gamma', label: 'GAMMA' },
        { value: 'alpha', label: 'ALPHA' },
      ])
      expect(calls.at(-1)).toEqual({ search: 'al', limit: 5, user: 'me' })
      expect((await send(providers, 'selectedIds=gamma')).body).toEqual([{ value: 'gamma', label: 'GAMMA' }])
    })

    test('выбранное, которое есть и в списке, не двоится', async () => {
      const same = defineSelectHandler({
        load: async () => ['alpha', 'beta'],
        byIds: async (ids) => ids,
        toItem: (name) => ({ value: name, label: name }),
      })
      expect((await send(same, 'search=a&selectedIds=beta')).body).toEqual([
        { value: 'alpha', label: 'alpha' },
        { value: 'beta', label: 'beta' },
      ])
    })
  })
})

describe('ошибки объявления', () => {
  const table = pgTable('lists_defs', {
    id: integer().primaryKey(),
    loose: integer(),
    micro: timestamp().notNull(),
    micros: timestamp({ precision: 6, mode: 'string' }).notNull(),
    body: json().notNull(),
    tags: text().array().notNull(),
    label: text().notNull(),
  })
  const define = (options: object) => () =>
    defineListHandler(viewClients, {
      id: table.id,
      sort: { label: { column: table.label } },
      defaultSort: { sortBy: 'label', sortOrder: 'asc' },
      fetch: async () => [],
      ...options,
    })

  test.each([
    ['колонка другой таблицы без nullable', { sort: { label: { column: clients.name } } }, 'укажите nullable'],
    ['время с микросекундами', { sort: { label: { column: table.micro } } }, 'precision: 3'],
    ['время строкой с микросекундами', { sort: { label: { column: table.micros } } }, 'precision: 3'],
    ['id — время с микросекундами', { id: table.micro }, 'precision: 3'],
    ['json', { sort: { label: { column: table.body } } }, 'не годится для курсора'],
    ['массив', { sort: { label: { column: table.tags } } }, 'не годится для курсора'],
    ['выражение вместо колонки', { sort: { label: {} } }, 'нужна column'],
    ['id с пустыми значениями', { id: table.loose }, 'NOT NULL'],
    ['limit за пределом', { limit: 500 }, 'limit — от 1 до 200'],
    ['maxDepth у курсорной сортировки', { sort: { label: { column: table.label, maxDepth: 100 } } }, 'maxDepth'],
    ['page без итога', { mode: 'page', countable: false }, 'totalItems'],
  ])('%s', (_case, options, message) => {
    expect(define(options)).toThrow(message)
  })

  test('те же колонки с offset и в режиме page не мешают', () => {
    expect(define({ sort: { label: { strategy: 'offset', column: table.micro } } })).not.toThrow()
    expect(define({ mode: 'page', sort: { label: { column: clients.name } } })).not.toThrow()
    expect(define({ sort: { label: { column: clients.name, nullable: false } } })).not.toThrow()
  })

  test('runList проверяет то же', async () => {
    const run = runList(
      { query: {}, user: { id: 'me', permissions: [] } },
      {
        id: table.id,
        sort: { micro: { column: table.micro } },
        defaultSort: { sortBy: 'micro', sortOrder: 'asc' },
        fetch: async () => [],
      },
    )
    await expect(run).rejects.toThrow('precision: 3')
  })

  test('селект с limit за пределом', () => {
    expect(() =>
      defineSelectHandler({
        limit: 0,
        load: async () => [],
        byIds: async () => [],
        toItem: () => ({ value: 1, label: '' }),
      }),
    ).toThrow('limit — от 1 до 200')
  })

  test('режим page без totalItems от fetch — громкая ошибка', async () => {
    const run = runList(
      { query: {}, user: { id: 'me', permissions: [] } },
      {
        id: clients.id,
        sort: { id: { column: clients.id } },
        defaultSort: { sortBy: 'id', sortOrder: 'asc' },
        mode: 'page',
        fetch: async () =>
          db
            .select({ id: sql<number>`1` })
            .from(clients)
            .orderBy(asc(clients.id))
            .limit(1),
      },
    )
    await expect(run).rejects.toThrow('нужен totalItems')
  })
})
