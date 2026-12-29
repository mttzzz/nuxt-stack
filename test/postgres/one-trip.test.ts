import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

import { DrizzleQueryError, eq, inArray, type SQL, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  integer,
  json,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { createPostgresClient, isTransientPgError, rootCauseMessage } from '../../src/postgres/index.ts'
import { inOneTrip } from '../../src/postgres/one-trip.ts'
import { metered } from '../../src/realtime/meter.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { openWire, type Wire } from './fixtures/wire.ts'

/* Everything against the same driver without the layer: whatever it stores, answers or refuses is what is right here. */

setDefaultTimeout(60_000)

const bigintAsText = { bigint: { to: 20, from: [20], parse: Number, serialize: (value: unknown) => String(value) } }
const bigintInHex = {
  bigint: { to: 20, from: [20], parse: Number, serialize: (value: number) => `0x${value.toString(16)}` },
}

let database: TestDatabase
let wire: Wire
const open: { end: () => Promise<unknown> }[] = []

function ours(options: Partial<Parameters<typeof createPostgresClient>[0]> = {}): postgres.Sql {
  const client = createPostgresClient({ applicationName: 'one-trip', url: wire.url, max: 1, ...options })
  open.push(client)
  return client
}
function plain(types?: Record<string, postgres.PostgresType>): postgres.Sql {
  const client = postgres(wire.url, {
    max: 1,
    prepare: false,
    query_timeout: 60,
    onnotice: () => {},
    ...(types && { types }),
  })
  open.push(client)
  return client
}

/** What came of it, in words that can be compared: the rows, or the error as far as anybody reads it. */
async function outcome(work: () => PromiseLike<unknown>): Promise<unknown> {
  try {
    return { rows: structuredClone(await work()) }
  } catch (error) {
    const cause = error instanceof DrizzleQueryError ? error.cause : error
    const { code, message, name, query, args } = cause as Error & Record<string, unknown>
    return { code, message, name, query, args, root: rootCauseMessage(error), isTransient: isTransientPgError(error) }
  }
}
/** The trips of each of `count` turns. */
async function tripsOf(count: number, work: () => PromiseLike<unknown>): Promise<number[]> {
  const counted: number[] = []
  for (let turn = 0; turn < count; turn += 1) {
    wire.trips()
    await work()
    counted.push(wire.trips())
  }
  return counted
}

beforeAll(async () => {
  database = await openTestDatabase(186)
  wire = openWire(database.url)
})
beforeEach(async () => {
  await Promise.all(open.splice(0).map((client) => client.end()))
  await database.client.unsafe('drop schema public cascade; create schema public')
})
afterAll(async () => {
  await Promise.all(open.splice(0).map((client) => client.end()))
  wire?.stop()
  await database?.client.end()
})

describe('trips on the wire', () => {
  /* Red after an update of the driver: the inside it leans on has moved, and every portal is back at two trips. */
  test('two for the first time, then one: outside, in a transaction and in a savepoint', async () => {
    const db = drizzle({ client: ours() })
    const ask = (one: Pick<typeof db, 'execute'>, name: string) => () =>
      one.execute(sql`select ${name}::text as name, ${7}::int as n, ${true}::boolean as flag, ${null}::text as nothing`)
    await db.execute(sql`select 1`)

    expect(await tripsOf(3, ask(db, 'a'))).toEqual([2, 1, 1])
    await db.transaction(async (tx) => {
      const inside = (value: string) => () => tx.execute(sql`select ${value}::varchar as inside`)
      expect(await tripsOf(3, inside('a'))).toEqual([2, 1, 1])
      await tx.transaction(async (nested) => {
        expect(await tripsOf(2, () => nested.execute(sql`select ${'b'}::varchar as inside`))).toEqual([1, 1])
        expect(await tripsOf(2, () => nested.execute(sql`select ${'b'}::text as deepest`))).toEqual([2, 1])
      })
    })
  })

  test('a parameter whose type drizzle knows, as json has it, does not cost the others their trip', async () => {
    const notes = pgTable('notes', { name: text(), note: jsonb() })
    await database.client`create table notes (name text, note jsonb)`
    const db = drizzle({ client: ours() })
    await db.execute(sql`select 1`)

    expect(await tripsOf(3, () => db.insert(notes).values({ name: 'a', note: { a: 1 } }))).toEqual([2, 1, 1])
  })

  test('a `serialize` of the client is kept: one trip where it writes the value as it is, two where it does not', async () => {
    await database.client`create table counted (n bigint)`
    const answers: unknown[] = []
    for (const [types, trips] of [
      [bigintAsText, [2, 1, 1]],
      [bigintInHex, [2, 2, 2]],
    ] as const) {
      const client = ours({ types })
      await client`select 1`
      expect(
        await tripsOf(3, async () =>
          answers.push(...(await client.unsafe('insert into counted values ($1) returning n', [255]))),
        ),
      ).toEqual([...trips])
    }
    expect(answers).toEqual(Array.from({ length: 6 }, () => ({ n: 255 })))
  })

  test('texts without end do not stay: the oldest one is asked for anew, and a very long one each time', async () => {
    const client = ours()
    const ask = (number: number) => () => client.unsafe(`select $1::text as c${String(number)}`, ['a'])
    for (let number = 0; number <= 1000; number += 1) await ask(number)()

    expect(await tripsOf(1, ask(1000))).toEqual([1])
    expect(await tripsOf(1, ask(0))).toEqual([2])
    const long = `select $1::text as x /* ${'x'.repeat(10_000)} */`
    expect(await tripsOf(3, () => client.unsafe(long, ['a']))).toEqual([2, 2, 2])
  })

  const nothing = (): void => undefined
  test.each([
    ['nothing of it', {}],
    ['no `build`', { resolve: nothing, reject: nothing }],
    ['no `resolve`', { build: () => ({ values: ['a'], oids: [0] }), reject: nothing }],
    ['a `build` that says something else', { build: () => ({}), resolve: nothing, reject: nothing }],
  ])('a driver with another inside, %s: its query is handed over as it is', (_, inside) => {
    const strange = { ...inside }
    const client = { options: { serializers: {} }, unsafe: () => strange }
    const taught = inOneTrip(client as unknown as postgres.Sql)

    for (let turn = 0; turn < 3; turn += 1) expect(taught.unsafe('select $1', ['a']) as unknown).toBe(strange)
    expect(strange).toEqual(inside)
  })
  test('a driver that no longer tells the types: they are not taken for known', () => {
    const query = {
      build: () => query.built,
      built: { values: ['a'], oids: [0] },
      resolve: (_: unknown) => {},
      reject: nothing,
    }
    const client = { options: plain().options, unsafe: () => query }
    const taught = inOneTrip(client as unknown as postgres.Sql)

    for (const answer of [[], { statement: {} }, { statement: { types: [] } }]) {
      void taught.unsafe('select $1', ['a'])
      query.resolve(answer)
    }
    void taught.unsafe('select $1', ['a'])

    expect(query.built.oids).toEqual([0])
  })
})

const LARGE = `${'large "text" 😀 '.repeat(60_000)}end`
const WHEN = new Date('2026-01-02T03:04:05.678Z')

describe('values are the same as without it', () => {
  const kinds = `t text, v varchar(40), c char(5), i int, b bigint, n numeric(12, 2), f float8, flag boolean, d date, ts timestamptz, tn timestamp,
    tm time, iv interval, j jsonb, js json, u uuid, a int[], ta text[], ja jsonb[], m mood, bytes bytea, ip inet, own email`
  const values: [column: string, ...values: unknown[]][] = [
    [
      't',
      'text',
      '',
      ' ',
      '7',
      'null',
      'true',
      '{"a":1}',
      '"quoted"',
      "it's",
      'back\\slash',
      '\\x41',
      'line\nbreak',
      'эмодзи 😀',
      LARGE,
      7,
      7.5,
      true,
      WHEN,
      'a\0b',
    ],
    ['v', 'text', '', 'x'.repeat(41), '😀'],
    ['c', 'ab', ''],
    ['i', 7, '7', -0, 7.5, 'seven', '', true, 3_000_000_000],
    ['b', '9007199254740993', 9_007_199_254_740_993n, 7, '7'],
    ['n', '12.345', 12.345, '1e3', 'NaN', Number.NaN, 1e21],
    ['f', 0.1, 1e-7, 'Infinity', Number.POSITIVE_INFINITY, '-0'],
    ['flag', true, false, 'true', 'f', 1, 'yes'],
    ['d', '2026-01-02', WHEN, 20_260_102, 'tomorrow'],
    ['ts', WHEN, WHEN.toISOString(), '2026-01-02', '2026-01-02 03:04:05+03', WHEN.getTime()],
    ['tn', WHEN, WHEN.toISOString(), '2026-01-02 03:04:05'],
    ['tm', '03:04:05'],
    ['iv', '1 day', '2 hours'],
    ['j', 'text', '{"a":1}', '7', 7, true, { a: 1 }, ['x'], { a: null }, '😀'],
    ['js', 'text', '{"a": 1}', 7, true, { a: 1 }],
    ['u', '4c5b1c54-3a4a-4d4c-9d0a-8f6f0a1b2c3d', '12345678-0000-0000-0000-000000000000', 'not one'],
    ['a', [1, 2], [], '{1,2}', '{}', [null]],
    ['ta', ['one', 'two, "three"', 'back\\slash', null], [], '{a,b}'],
    ['ja', [{ a: 1 }, 'x'], '{}'],
    ['m', 'good', 'nothing of ours'],
    ['bytes', new Uint8Array([0, 1, 255]), 'ab', '\\x0102', 'a\\134b'],
    ['ip', '192.0.2.1'],
    ['own', 'a@example.com', 'nobody'],
  ]
  beforeEach(async () => {
    await database.client.unsafe(
      `create type mood as enum ('good', 'bad'); create domain email as text check (value like '%@%'); create table kinds (id int, ${kinds})`,
    )
  })

  /** Each value after another one that has gone well, so that the text is known, and once more. */
  const written = async (client: postgres.Sql, column: string, all: unknown[]): Promise<unknown[]> => {
    const answers: unknown[] = []
    const insert = `insert into kinds (${column}) values ($1) returning ${column}, ${column}::text as stored`
    const find = `select count(*)::int as count from kinds where ${column}::text = ($1::${column === 'c' ? 'text' : 'text'})`
    for (const value of [null, ...all, ...all]) {
      await client.unsafe(insert, [null])
      answers.push(await outcome(() => client.unsafe(insert, [value as never])))
      if (typeof value === 'string') answers.push(await outcome(() => client.unsafe(find, [value])))
    }
    return answers
  }
  test.each(values)('%s', async (column, ...all) => {
    const theirs = await written(plain(), column, all)
    await database.client`truncate kinds`

    expect(await written(ours(), column, all)).toEqual(theirs)
  })
  test('under a `serialize` of the client', async () => {
    for (const types of [bigintAsText, bigintInHex]) {
      await database.client`truncate kinds`
      const theirs = await written(plain(types), 'b', [255, '7', 'x'])
      await database.client`truncate kinds`
      expect(await written(ours({ types }), 'b', [255, '7', 'x'])).toEqual(theirs)
    }
  })

  /* `trips`: of each one when its text is known. Two where the value is written by its type, looks like JSON, or its text
     has just failed; none for what cannot be sent. */
  const expressions: [name: string, trips: number[], ...asked: SQL[]][] = [
    ['$1::jsonb', [2, 2, 2, 2], ...['{"a":1}', 'text', '7', ''].map((value) => sql`select ${value}::jsonb as got`)],
    [
      '$1::text::jsonb',
      [2, 1, 2],
      ...['{"a":1}', 'text', '7'].map((value) => sql`select ${value}::text::jsonb as got`),
    ],
    ['in (…)', [1, 1, 2], ...[['a'], ['a', 'b'], ['7', 'b']].map((list) => sql`select ${'a'}::text in ${list} as got`)],
    [
      'any($1)',
      [2, 2, 2, 2],
      ...[['a', 'b'], ['b'], [], ['7']].map((list) => sql`select ${'a'}::text = any(${sql.param(list)}) as got`),
    ],
    ['a type inferred from around', [1, 1, 2], ...[1, 2.5, 'x'].map((value) => sql`select ${value} + 1 as got`)],
    ['no type at all', [2, 2, 1], ...['x', '7', null].map((value) => sql`select ${value} is null as got`)],
    ['a bare one', [1, 1, 1, 1, 1], ...['x', 7, true, null, LARGE].map((value) => sql`select ${value} as got`)],
    ['coalesce', [1, 2, 1], ...['x', '7', null].map((value) => sql`select coalesce(${value}, 'y') as got`)],
    ['limit', [1, 1, 2], ...[1, 0, '1'].map((value) => sql`select n from generate_series(1, 3) n limit ${value}`)],
    [
      'an interval',
      [1, 2],
      ...['1 day', '7'].map((value) => sql`select (timestamp '2026-01-02' - ${value}::interval)::text as got`),
    ],
    ['undefined', [1, 0, 1], ...['x', undefined, 'x'].map((value) => sql`select ${sql.param(value)}::text as got`)],
  ]
  test.each(expressions)('%s', async (_, trips, ...asked) => {
    const counted: number[] = []
    const said = async (client: postgres.Sql): Promise<unknown[]> => {
      const db = drizzle({ client })
      const answers: unknown[] = []
      for (const one of [...asked, ...asked])
        counted.push(...(await tripsOf(1, async () => answers.push(await outcome(() => db.execute(one))))))
      return answers
    }
    const mine = await said(ours())
    expect(counted.slice(asked.length)).toEqual(trips)
    expect(mine).toEqual(await said(plain()))
  })

  test('types that came with the values: a nullable jsonb of drizzle, null and a value in turn', async () => {
    const notes = pgTable('notes', { name: text(), note: jsonb() })
    await database.client`create table notes (name text, note jsonb)`
    const said = async (client: postgres.Sql): Promise<unknown[]> => {
      const db = drizzle({ client })
      const answers: unknown[] = []
      /* Of the two in `values` the bare one takes after the other: a text beside a null, json beside a value. */
      for (const note of [null, null, { a: 1 }, { a: 1 }, null, 'text', null, 'text', 'text', { a: 1 }, null, null]) {
        answers.push(
          await outcome(() => db.insert(notes).values({ name: 'a', note }).returning()),
          await outcome(() =>
            db.execute(
              sql`select x, pg_typeof(x)::text as type from (values (${sql.param(note, notes.note)}), (${'bare'})) as t (x)`,
            ),
          ),
        )
      }
      return answers
    }
    const mine = await said(ours())
    expect(mine).toEqual(await said(plain()))
    expect(mine.filter((answer) => !Object.hasOwn(answer as object, 'rows'))).toEqual([])
  })
  test('another number of values than the text has is refused as before', async () => {
    const said = async (client: postgres.Sql): Promise<unknown[]> => {
      const answers: unknown[] = []
      for (const given of [['a'], ['a'], ['a', 'b'], ['a'], ['a', 'b'], ['a']])
        answers.push(await outcome(() => client.unsafe('select $1::text as x', given)))
      return answers
    }
    expect(await said(ours())).toEqual(await said(plain()))
  })

  test('through the columns of drizzle: written, found and read', async () => {
    const mood = pgEnum('mood', ['good', 'bad'])
    const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' })
    const many = pgTable('many', {
      t: text(),
      v: varchar({ length: 40 }),
      i: integer(),
      b: bigint({ mode: 'number' }),
      big: bigint({ mode: 'bigint' }),
      n: numeric({ precision: 12, scale: 2 }),
      nn: numeric({ precision: 12, scale: 2, mode: 'number' }),
      f: doublePrecision(),
      flag: boolean(),
      d: date(),
      dd: date({ mode: 'date' }),
      ts: timestamp({ withTimezone: true }),
      tss: timestamp({ withTimezone: true, mode: 'string' }),
      tn: timestamp(),
      j: jsonb(),
      js: json(),
      u: uuid(),
      a: integer().array(),
      ta: text().array(),
      m: mood(),
      bytes: bytea(),
    })
    await database.client
      .unsafe(`create table many (t text, v varchar(40), i int, b bigint, big bigint, n numeric(12, 2), nn numeric(12, 2), f float8, flag boolean,
      d date, dd date, ts timestamptz, tss timestamptz, tn timestamp, j jsonb, js json, u uuid, a int[], ta text[], m mood, bytes bytea)`)
    const row = {
      t: 'one "two" \\ three',
      v: '7',
      i: -7,
      b: 9_007_199_254_740_991,
      big: 9_007_199_254_740_993n,
      n: '12.50',
      nn: 12.5,
      f: 1e-7,
      flag: false,
      d: '2026-01-02',
      dd: new Date('2026-01-02T00:00:00Z'),
      ts: WHEN,
      tss: '2026-01-02 03:04:05.678+00',
      tn: WHEN,
      u: '4c5b1c54-3a4a-4d4c-9d0a-8f6f0a1b2c3d',
      a: [1, 2],
      ta: ['one', 'two, "three"', 'null'],
      m: 'good' as const,
      bytes: new Uint8Array([1, 2]),
    }
    const said = async (client: postgres.Sql): Promise<unknown[]> => {
      const db = drizzle({ client })
      const answers: unknown[] = []
      const tell = (...told: unknown[]): void => void answers.push(...told)
      for (const value of [{ a: 1, b: ['x', null] }, 'text', '{"a":1}', 7, true, null, ['x']]) {
        await db.delete(many)
        tell(
          await db
            .insert(many)
            .values([{ ...row, j: value, js: value }, { t: value === null ? null : 'x' }])
            .returning(),
        )
        for (const key of [
          't',
          'v',
          'i',
          'b',
          'big',
          'n',
          'nn',
          'f',
          'flag',
          'd',
          'dd',
          'ts',
          'tss',
          'tn',
          'u',
          'a',
          'ta',
          'm',
        ] as const)
          tell(
            await db
              .select()
              .from(many)
              .where(eq(many[key], row[key] as never)),
          )
        tell(
          await db
            .select()
            .from(many)
            .where(inArray(many.t, [row.t, 'x'])),
        )
        tell([...(await database.client`select many::text as stored from many`)])
      }
      return answers
    }
    expect(await said(ours())).toEqual(await said(plain()))
  })
})

describe('a migration while the process lives', () => {
  const changes: [name: string, from: string, to: string, ask: string, before: unknown[], after: unknown[][]][] = [
    [
      'int → bigint',
      'int',
      'type bigint',
      'update t set x = $1 returning x::text',
      [7],
      [[3_000_000_000], ['7'], ['3000000000']],
    ],
    ['int → numeric', 'int', 'type numeric', 'update t set x = $1 returning x::text', [7], [[7.5], ['7.5']]],
    [
      'int → text, searched',
      'int',
      'type text',
      'select count(*)::int as n from t where x = $1',
      [7],
      [[7], ['7'], ['x']],
    ],
    [
      'date → timestamptz',
      'date',
      'type timestamptz',
      'update t set x = $1 returning x::text',
      ['2026-01-02'],
      [['2026-01-02T03:04:05Z'], [WHEN]],
    ],
    [
      'real → double precision',
      'real',
      'type float8',
      'update t set x = $1 returning x::text',
      [1.5],
      [[1234567.891], ['1234567.891']],
    ],
    [
      'text → an enum',
      'text',
      'type mood using x::mood',
      'update t set x = $1 returning x::text',
      ['good'],
      [['bad'], ['none']],
    ],
    [
      'text → boolean',
      'text',
      'type boolean using true',
      'update t set x = $1 returning x::text',
      ['good'],
      [['yes'], ['true'], [true]],
    ],
    ['boolean → text', 'boolean', 'type text', 'update t set x = $1 returning x::text', [true], [[true], [false]]],
    [
      'text → bytea',
      'text',
      `type bytea using convert_to(x, 'UTF8')`,
      'update t set x = $1 returning x::text',
      ['good'],
      [['a\\134b'], ['\\x41'], ['эмодзи 😀']],
    ],
    [
      'int → date',
      'int',
      'type date using null',
      'update t set x = $1 returning x::text',
      [7],
      [[20_260_102], ['2026-01-02']],
    ],
    [
      'int → timestamptz',
      'int',
      'type timestamptz using null',
      'update t set x = $1 returning x::text',
      [7],
      [[20_260_102], [1_767_323_045_000]],
    ],
    [
      'jsonb → text',
      'jsonb',
      'type text',
      'update t set x = $1 returning x::text',
      ['good'],
      [['good'], ['{"a":1}'], [7]],
    ],
    [
      'text → jsonb, values that are JSON',
      'text',
      'type jsonb using to_jsonb(x)',
      'update t set x = $1 returning x::text',
      ['good'],
      [['{"a":1}'], [' [1]'], ['7'], ['-1.5e3'], ['null'], ['true '], ['"x"'], [7], [true], [Number.NaN]],
    ],
    ['the column is gone', 'text', 'gone', 'select x from t where x = $1', ['good'], [['good']]],
  ]
  test.each(changes)('%s: the same as without it', async (_, from, to, ask, before, after) => {
    const said = async (make: () => postgres.Sql, value: unknown[]): Promise<unknown[]> => {
      await database.client.unsafe(
        `drop table if exists t; drop type if exists mood; create type mood as enum ('good', 'bad'); create table t (id int, x ${from})`,
      )
      await database.client.unsafe(`insert into t values (1, null)`)
      const client = make()
      for (let turn = 0; turn < 2; turn += 1) await client.unsafe(ask, before as never[])
      await database.client.unsafe(to === 'gone' ? 'alter table t drop column x' : `alter table t alter column x ${to}`)
      const inside = await outcome(() => client.begin(async (tx) => tx.unsafe(ask, value as never[])))
      return [
        inside,
        await outcome(() => client.unsafe(ask, value as never[])),
        await outcome(() => client.unsafe(ask, value as never[])),
      ]
    }
    for (const value of after) expect(await said(() => ours(), value)).toEqual(await said(() => plain(), value))
  })

  test('int → timestamptz, a number beside a text: refused aloud, right the next time', async () => {
    await database.client`create table t (name text, x int)`
    await database.client`insert into t values ('a', null)`
    const client = ours()
    const write = (x: number) => client.unsafe('update t set x = $1 where name = $2 returning x::text', [x, 'a'])
    await write(7)
    await write(7)
    await database.client`alter table t alter column x type timestamptz using null`

    expect(await outcome(() => write(WHEN.getTime()))).toMatchObject({ code: '22008' })
    expect(await outcome(() => write(WHEN.getTime()))).toEqual({ rows: [{ x: '2026-01-02 03:04:05.678+00' }] })
  })

  test('text → jsonb, a value that is not JSON: one caller is refused aloud once, and stores it right the next time', async () => {
    await database.client`create table t (x text)`
    await database.client`insert into t values (null)`
    const client = ours()
    const write = () => client.unsafe('update t set x = $1 returning x::text', ['good'])
    await write()
    await write()
    await database.client`alter table t alter column x type jsonb using to_jsonb(x)`

    expect(await outcome(write)).toMatchObject({ code: '22P02', message: 'invalid input syntax for type json' })
    expect(await outcome(write)).toEqual({ rows: [{ x: '"good"' }] })
  })
})

describe('the rest of the driver', () => {
  const twice = async (work: () => PromiseLike<unknown>): Promise<unknown[]> => [
    await outcome(work),
    await outcome(work),
    await outcome(work),
  ]

  test('errors: code, text, query, parameters and stack', async () => {
    await database.client`create table once (id int primary key)`
    const said = async (client: postgres.Sql): Promise<unknown[]> => {
      const db = drizzle({ client })
      const answers = [
        ...(await twice(() => client.unsafe('insert into once values ($1)', [1]))),
        ...(await twice(() => client.unsafe('select $1::text from nowhere', ['a']))),
        ...(await twice(() => db.execute(sql`insert into once values (${1})`))),
        ...(await twice(() => client.begin((tx) => tx.unsafe('insert into once values ($1)', [1])))),
      ]
      await client.unsafe('select $1::int as n', [1])
      const failureOf = (work: PromiseLike<unknown>): PromiseLike<unknown> =>
        work.then(undefined, (failure: unknown) => failure)
      const error = await failureOf(client.unsafe('select $1::int as n', ['x']))
      const wrapped = await failureOf(db.execute(sql`select ${'x'}::int`))
      await database.client`truncate once`
      return [
        ...answers,
        error instanceof Error && error.stack?.includes('one-trip.test.ts'),
        wrapped instanceof DrizzleQueryError && [
          wrapped.query,
          wrapped.params,
          wrapped.stack?.includes('one-trip.test.ts'),
        ],
      ]
    }
    expect(await said(ours())).toEqual(await said(plain()))
  })

  test('a deadline holds for those that wait behind others too', async () => {
    const client = ours({ queryTimeoutSeconds: 1 })
    const wait = (seconds: number) => client.unsafe('select pg_sleep($1::float8), $2::text as x', [seconds, 'a'])
    await wait(0)

    const started = performance.now()
    const all = await Promise.all(Array.from({ length: 60 }, () => outcome(() => wait(0.2))))

    expect(performance.now() - started).toBeLessThan(2000)
    const late = all.filter((one) => !Object.hasOwn(one as object, 'rows'))
    expect(late.length).toBeGreaterThan(50)
    for (const one of late) expect(one).toMatchObject({ code: 'QUERY_TIMEOUT' })
  })

  test('a write whose caller was told `QUERY_TIMEOUT` is not stored afterwards', async () => {
    await database.client`create table held (id int primary key, n int)`
    await database.client`insert into held values (1, 0)`
    const client = ours({ max: 3, queryTimeoutSeconds: 0.5 })
    const write = () => client.unsafe('update held set n = n + 1 where id = $1 and $2::text is not null', [1, 'a'])
    await write()
    await write()

    const told = await database.client.begin(async (tx) => {
      await tx`select from held where id = 1 for update`
      const all = Promise.all(Array.from({ length: 30 }, () => outcome(write)))
      await Bun.sleep(1200)
      return { all }
    })
    for (const one of await told.all) expect(one).toMatchObject({ code: 'QUERY_TIMEOUT' })
    await Bun.sleep(300)

    expect([...(await database.client`select n from held`)]).toEqual([{ n: 2 }])
  })

  test('a write cancelled while it waits is not stored', async () => {
    await database.client`create table t (x text)`
    const client = ours()
    const write = () => client.unsafe('insert into t values ($1)', ['a'])
    const slow = () => client.unsafe('select pg_sleep(0.3), $1::text as x', ['a'])
    await write()
    await slow()

    const neighbour = outcome(slow)
    const waiting = write()
    const ended = outcome(() => waiting)
    await Bun.sleep(50)
    await waiting.cancel()

    expect(await ended).toMatchObject({ code: '57014' })
    expect(await neighbour).toEqual({ rows: [{ pg_sleep: '', x: 'a' }] })
    expect([...(await database.client`select count(*)::int as n from t`)]).toEqual([{ n: 1 }])
  })

  test('a full pool: transactions, connections of their own and statements all come to their turn', async () => {
    const client = ours({ max: 2, queryTimeoutSeconds: 10 })
    const db = drizzle({ client })
    const ask = (one: Pick<typeof db, 'execute'>, name: string) => one.execute(sql`select ${name}::text as name`)
    const work = Array.from({ length: 60 }, async (_, turn) => {
      if (turn % 3 === 0) return ask(db, 'alone')
      if (turn % 3 === 1) {
        /* At once inside of a transaction, and in a savepoint. */
        return db.transaction(async (tx) => {
          await Promise.all(['a', 'b', 'c'].map((name) => ask(tx, name)))
          return tx.transaction((nested) => Promise.all([ask(nested, 'd'), ask(nested, 'e')]))
        })
      }
      const own = await client.reserve()
      try {
        return await Promise.all(['a', 'b'].map((name) => own.unsafe('select $1::text as x', [name])))
      } finally {
        own.release()
      }
    })

    expect(await Promise.all(work)).toHaveLength(60)
  })

  test('a deadline and a cancel stop a statement that is known, and the next one is well', async () => {
    const client = ours({ queryTimeoutSeconds: 0.5 })
    const wait = (seconds: number) => client.unsafe('select pg_sleep($1::float8), $2::text as x', [seconds, 'a'])
    await wait(0)
    expect(await outcome(() => wait(20))).toMatchObject({ code: 'QUERY_TIMEOUT' })
    await wait(0)
    const cancelled = wait(20)
    const ended = outcome(() => cancelled)
    await Bun.sleep(100)
    await cancelled.cancel()
    expect(await ended).toMatchObject({ code: '57014' })
    expect(await outcome(() => wait(0))).toEqual({ rows: [{ pg_sleep: '', x: 'a' }] })
  })

  test('raw, values, forEach, cursor, describe, simple, batch, file, copy, a connection of its own', async () => {
    const path = `${import.meta.dir}/../../.tmp/one-trip.sql`
    await Bun.write(path, 'select $1::text as x')
    const said = async (client: postgres.Sql): Promise<unknown[]> => {
      const series = () => client.unsafe('select n, $1::text as x from generate_series(1, 3) n', ['a'])
      const answers: unknown[] = []
      const tell = (...told: unknown[]): void => void answers.push(...told)
      for (let turn = 0; turn < 3; turn += 1) {
        tell(await outcome(() => series()), await outcome(() => series().values()), await outcome(() => series().raw()))
        const each: unknown[] = []
        /* oxlint-disable-next-line unicorn/no-array-for-each -- it is the driver's */
        await series().forEach((row) => void each.push(row))
        for await (const rows of series().cursor(2)) each.push([...rows])
        tell(each, (await series().describe()).types)
        tell(
          await outcome(() => client.unsafe('select 1 as a; select 2 as b').simple()),
          await outcome(() => client.unsafe('select 1 as a')),
        )
        tell(await outcome(() => client.batch([series(), series()])), await outcome(() => client.file(path, ['a'])))
        tell(await outcome(() => client`select ${'a'}::text as x`))
        await client.unsafe('create temp table if not exists copied (x text)')
        const copying = await client.unsafe('copy copied from stdin').writable()
        copying.end(`row ${String(turn)}\n`)
        await new Promise((resolve) => copying.once('finish', resolve))
        tell(await outcome(() => client.unsafe('select x from copied')))
        const own = await client.reserve()
        tell(await outcome(() => own.unsafe('select $1::text as x', ['a'])))
        own.release()
      }
      return answers
    }
    expect(await said(ours())).toEqual(await said(plain()))
    await Bun.file(path).delete()
  })

  test('the diagnostics channel tells of each statement once, with its text', async () => {
    const heard: unknown[] = []
    const hear = (message: unknown): void => void heard.push((message as { query: string }).query)
    subscribe('tracing:postgres:query:start', hear)
    try {
      const client = ours()
      const costs: number[] = []
      for (let turn = 0; turn < 3; turn += 1) {
        await metered(
          async () => client.unsafe('select $1::text as x, pg_sleep(0.05)', ['a']),
          ({ databaseSeconds }) => costs.push(databaseSeconds),
        )
      }
      expect(heard).toEqual(Array.from({ length: 3 }, () => 'select $1::text as x, pg_sleep(0.05)'))
      for (const seconds of costs) {
        expect(seconds).toBeGreaterThan(0.04)
        expect(seconds).toBeLessThan(0.099)
      }
    } finally {
      unsubscribe('tracing:postgres:query:start', hear)
    }
  })
})
