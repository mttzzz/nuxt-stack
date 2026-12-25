import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { asc } from 'drizzle-orm'
import { type AnyPgColumn, integer, pgTable, text, date, timestamp, uuid } from 'drizzle-orm/pg-core'
import { z } from 'zod'

import {
  boolArray,
  containsPattern,
  dateRange,
  dateRangeWhere,
  dayBounds,
  enumArray,
  idArray,
  intFilter,
  searchWhere,
} from '../../src/lists/index.ts'
import { parseDay, startOfDay } from '../../src/lists/zone.ts'
import { presetBounds, presetDays } from '../../src/tables/date-presets.ts'
import { openListsDatabase } from './database.ts'

const database = await openListsDatabase(87)
const { db } = database
afterAll(() => database.client.end())

/** The value or `'отказ'`: the filter schema does not throw. */
const read = (schema: z.ZodType, value: unknown): unknown => {
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : 'отказ'
}

const uuids = pgTable('lists_uuids', { id: uuid().primaryKey() })
const numbers = pgTable('lists_numbers', { id: integer().primaryKey(), label: text().notNull() })

describe('значения фильтров', () => {
  test('список: повторённые ключи, запятые, пробелы и пустые куски', () => {
    const status = enumArray(['open', 'closed', 'draft'])
    expect(read(status, 'open')).toEqual(['open'])
    expect(read(status, ['open, closed', ' draft ', ''])).toEqual(['open', 'closed', 'draft'])
    expect(read(status, '')).toEqual([])
    expect(read(status, ['open', 'gone'])).toBe('отказ')
  })

  test('перечисление объектом — как массивом', () => {
    expect(read(enumArray({ a: 'x', b: 'y' }), 'x,y')).toEqual(['x', 'y'])
    expect(read(enumArray({ a: 'x' }), 'a')).toBe('отказ')
  })

  test('idArray без колонки — строки, с колонкой — сверенные с её типом', () => {
    expect(read(idArray(), ['a,b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(read(idArray(numbers.id), '1,2147483647,-3')).toEqual([1, 2_147_483_647, -3])
    for (const value of ['2147483648', '1.5', 'abc', '1e3']) expect(read(idArray(numbers.id), value)).toBe('отказ')
    const id = '0190b6c4-7a1e-7c3a-9f0e-1f2a3b4c5d6e'
    expect(read(idArray(uuids.id), id)).toEqual([id])
    expect(read(idArray(uuids.id), 'abc')).toBe('отказ')
  })

  test('boolArray: оба значения сразу — оба в ответе, без повторов', () => {
    expect(read(boolArray(), 'false,true,false')).toEqual([false, true])
    expect(read(boolArray(), 'yes')).toBe('отказ')
  })

  test('intFilter: целое в границах int4 и своих', () => {
    expect(read(intFilter(), '-2147483648')).toBe(-2_147_483_648)
    expect(read(intFilter({ min: 1, max: 10 }), '10')).toBe(10)
    for (const value of ['2147483648', '-2147483649', '1.5', 'abc', '', ' 1', '1e3', ['1', '2']]) {
      expect(read(intFilter(), value)).toBe('отказ')
    }
    expect(read(intFilter({ min: 1 }), '0')).toBe('отказ')
    expect(read(intFilter({ max: 1e12 }), '3000000000')).toBe('отказ')
  })

  test('dateRange: только дни YYYY-MM-DD, которые есть в календаре', () => {
    const schema = z.object({ ...dateRange().shape, ...dateRange('paid').shape })
    expect(read(schema, { dateFrom: '2026-02-28', paidTo: '2028-02-29' })).toEqual({
      dateFrom: '2026-02-28',
      paidTo: '2028-02-29',
    })
    for (const value of [
      '2026-02-29',
      '2026-13-01',
      '01.02.2026',
      '2026-2-1',
      '2026-02-01T00:00:00Z',
      '',
      '9999-12-31',
    ]) {
      expect(read(schema, { dateFrom: value })).toBe('отказ')
      expect(read(schema, { paidTo: value })).toBe('отказ')
    }
    expect(read(schema, { dateTo: ['2026-01-01', '2026-01-02'] })).toBe('отказ')
  })
})

function start(iso: string, zone: string): string {
  const day = parseDay(iso)
  if (day === undefined) throw new Error(iso)
  return startOfDay(day, zone).toISOString()
}

describe('начало дня в зоне', () => {
  test.each([
    ['обычный день', '2026-08-17', 'Europe/Istanbul', '2026-08-16T21:00:00.000Z'],
    ['до весеннего перевода', '2026-03-29', 'Europe/Berlin', '2026-03-28T23:00:00.000Z'],
    ['после весеннего перевода', '2026-03-30', 'Europe/Berlin', '2026-03-29T22:00:00.000Z'],
    ['полуночи не было', '2026-09-06', 'America/Santiago', '2026-09-06T04:00:00.000Z'],
    ['полночь была дважды — первая', '2026-11-01', 'America/Havana', '2026-11-01T04:00:00.000Z'],
    ['зона с четвертью часа', '2026-01-01', 'Asia/Kathmandu', '2025-12-31T18:15:00.000Z'],
    ['негодная зона — UTC', '2026-08-17', 'Not/AZone', '2026-08-17T00:00:00.000Z'],
  ])('%s (%s, %s)', (_case, day, zone, instant) => {
    expect(start(day, zone)).toBe(instant)
  })

  /* For every day of the year: at this instant the day has already begun, and a
     millisecond earlier it has not yet. */
  test.each([
    'Europe/Berlin',
    'America/Santiago',
    'America/Havana',
    'Asia/Beirut',
    'Australia/Lord_Howe',
    'Pacific/Chatham',
    'America/Godthab',
  ])('весь год в %s', (zone) => {
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: zone })
    const wrong: string[] = []
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2027, 0, 1); day += 86_400_000) {
      const iso = new Date(day).toISOString().slice(0, 10)
      const instant = Date.parse(start(iso, zone))
      if (local.format(instant) !== iso || local.format(instant - 1) === iso) wrong.push(iso)
    }
    expect(wrong).toEqual([])
  })
})

describe('dayBounds', () => {
  test('дни зоны — моментами, день `to` входит целиком', () => {
    expect(dayBounds({ from: '2026-10-01', to: '2026-10-01' }, 'Europe/Minsk')).toEqual({
      from: new Date('2026-09-30T21:00:00.000Z'),
      to: new Date('2026-10-01T21:00:00.000Z'),
    })
    /* The day the clocks change is 23 hours long. */
    expect(dayBounds({ to: '2026-03-29' }, 'Europe/Berlin')).toEqual({ to: new Date('2026-03-29T22:00:00.000Z') })
  })

  test('пустой границы нет и среди ключей; негодная зона — UTC; негодный день — 400', () => {
    expect(Object.keys(dayBounds({ from: '', to: null }, 'Europe/Minsk'))).toEqual([])
    expect(dayBounds({ from: '2026-10-01' }, 'Not/AZone')).toEqual({ from: new Date('2026-10-01T00:00:00.000Z') })
    for (const from of ['2026-02-30', '01.02.2026', '12026-01-01']) {
      expect(() => dayBounds({ from }, 'UTC')).toThrow(expect.objectContaining({ status: 400 }))
    }
  })
})

describe('dateRangeWhere на базе', () => {
  const events = pgTable('lists_events', {
    id: integer().primaryKey(),
    at: timestamp({ precision: 3, withTimezone: true }).notNull(),
    day: date().notNull(),
    local: timestamp({ precision: 3 }).notNull(),
  })

  beforeAll(async () => {
    await database.client.unsafe(`
      drop table if exists lists_events;
      create table lists_events (id int primary key, at timestamptz(3) not null, day date not null, local timestamp(3) not null);
      insert into lists_events values
        (1, '2026-03-28T22:59:59.999Z', '2026-03-28', '2026-03-28 22:59:59.999'),
        (2, '2026-03-28T23:00:00.000Z', '2026-03-29', '2026-03-28 23:00:00'),
        (3, '2026-03-29T00:00:00.000Z', '2026-03-29', '2026-03-29 00:00:00'),
        (4, '2026-03-29T21:59:59.999Z', '2026-03-29', '2026-03-29 21:59:59.999'),
        (5, '2026-03-29T22:00:00.000Z', '2026-03-30', '2026-03-29 22:00:00'),
        (6, '2026-03-29T23:59:59.999Z', '2026-03-30', '2026-03-29 23:59:59.999'),
        (7, '2026-03-30T00:00:00.000Z', '2026-03-31', '2026-03-30 00:00:00')`)
  })

  const found = async (where: ReturnType<typeof dateRangeWhere>) => {
    const rows = await db.select({ id: events.id }).from(events).where(where).orderBy(asc(events.id))
    return rows.map((row) => row.id)
  }
  const day = { from: '2026-03-29', to: '2026-03-29' }

  test("'date' — сутки по UTC, последний день входит", async () => {
    expect(await found(dateRangeWhere(events.at, { ...day, kind: 'date' }))).toEqual([3, 4, 5, 6])
    expect(await found(dateRangeWhere(events.local, { ...day, kind: 'date' }))).toEqual([3, 4, 5, 6])
  })

  test('момент — сутки зоны, и в день перевода часов они короче', async () => {
    const kind = { moment: 'Europe/Berlin' }
    expect(await found(dateRangeWhere(events.at, { ...day, kind }))).toEqual([2, 3, 4])
  })

  test('зона из контекста; нет её или негодна — UTC', async () => {
    const kind = { moment: (context: { zone?: string }) => context.zone }
    expect(await found(dateRangeWhere(events.at, { ...day, kind }, { zone: 'Europe/Berlin' }))).toEqual([2, 3, 4])
    expect(await found(dateRangeWhere(events.at, { ...day, kind }, {}))).toEqual([3, 4, 5, 6])
    expect(await found(dateRangeWhere(events.at, { ...day, kind }, { zone: "'; drop" }))).toEqual([3, 4, 5, 6])
  })

  test('колонка date сравнивается днями, зона её не сдвигает', async () => {
    expect(await found(dateRangeWhere(events.day, { ...day, kind: 'date' }))).toEqual([2, 3, 4])
    expect(await found(dateRangeWhere(events.day, { ...day, kind: { moment: 'Europe/Berlin' } }))).toEqual([2, 3, 4])
  })

  /* 23:30 UTC is already the next day in Berlin: Postgres would truncate the boundary instants to yesterday. */
  const now = new Date('2026-03-28T23:30:00.000Z')

  test('пресет на колонке date — днями: «сегодня» берлинского вечера это 29-е', async () => {
    const days = presetDays('today', 'Europe/Berlin', now)
    expect(await found(dateRangeWhere(events.day, { ...days, kind: 'date' }))).toEqual([2, 3, 4])
  })

  test('готовые границы Date у колонки date — ошибка с подсказкой, а не сдвинутый день', () => {
    const bounds = presetBounds('today', 'Europe/Berlin', now)
    for (const range of [bounds, { from: bounds.from }, { to: bounds.to }]) {
      expect(() => dateRangeWhere(events.day, { ...range, kind: { moment: 'Europe/Berlin' } })).toThrow('presetDays')
    }
  })

  test("готовые границы Date с kind: 'date' — ошибка: западнее Гринвича они захватили бы чужой день", () => {
    const bounds = presetBounds('today', 'America/Havana', now)
    // @ts-expect-error for dates without time the bounds are days only
    expect(() => dateRangeWhere(events.at, { ...bounds, kind: 'date' })).toThrow('presetDays')
  })

  test('одна граница и ни одной', async () => {
    expect(await found(dateRangeWhere(events.at, { from: '2026-03-30', kind: 'date' }))).toEqual([7])
    expect(await found(dateRangeWhere(events.at, { to: '2026-03-28', kind: 'date' }))).toEqual([1, 2])
    expect(dateRangeWhere(events.at, { kind: 'date' })).toBeUndefined()
  })

  test('готовые границы: начало входит, конец нет', async () => {
    const bounds = { from: new Date('2026-03-28T23:00:00.000Z'), to: new Date('2026-03-29T22:00:00.000Z') }
    expect(await found(dateRangeWhere(events.at, { ...bounds, kind: { moment: 'Europe/Berlin' } }))).toEqual([2, 3, 4])
  })

  test('не день — отказ 400', () => {
    for (const from of ['2026-02-30', 'вчера', '2026-01-01T00:00:00Z']) {
      let thrown: unknown
      try {
        dateRangeWhere(events.at, { from, kind: 'date' })
      } catch (error) {
        thrown = error
      }
      expect(thrown).toMatchObject({ status: 400, data: { code: 'INVALID_QUERY' } })
    }
  })
})

describe('поиск', () => {
  const rows = pgTable('lists_search', { id: integer().primaryKey(), label: text().notNull(), note: text() })

  beforeAll(async () => {
    await database.client.unsafe(`
      drop table if exists lists_search;
      create table lists_search (id int primary key, label text not null, note text);
      insert into lists_search values (1, '100%', null), (2, '100x', null), (3, 'a_b', null), (4, 'axb', 'Привет'),
        (5, 'c\\d', null), (6, 'cd', 'x%y')`)
  })

  const found = async (term: string | undefined, columns: AnyPgColumn[] = [rows.label]) => {
    const list = await db.select({ id: rows.id }).from(rows).where(searchWhere(term, columns)).orderBy(asc(rows.id))
    return list.map((row) => row.id)
  }

  test.each([
    ['100%', [1]],
    ['%', [1]],
    ['a_b', [3]],
    ['_', [3]],
    [String.raw`c\d`, [5]],
    ['\\', [5]],
  ])('«%s» — буквы, а не образец', async (term, ids) => {
    expect(await found(term)).toEqual(ids)
  })

  test('по любой из колонок, без учёта регистра, без пробелов по краям', async () => {
    expect(await found('  привет ', [rows.label, rows.note])).toEqual([4])
    expect(await found('%', [rows.label, rows.note])).toEqual([1, 6])
  })

  test('пустой поиск — без условия', () => {
    expect(searchWhere('   ', [rows.label])).toBeUndefined()
    expect(searchWhere(undefined, [rows.label])).toBeUndefined()
    expect(containsPattern('50% _')).toBe(String.raw`%50\% \_%`)
  })
})
