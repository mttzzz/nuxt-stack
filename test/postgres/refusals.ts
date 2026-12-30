import { SQL } from 'bun'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'

import { createPostgresClient } from '../../src/postgres/index.ts'

/* Real refusals of Postgres that quote a value, through both drivers and drizzle: what the message, the detail and the context hold is
   decided by the database. */

/** What a person has written. Put together here: a source line beside a stack frame gets into the log too. */
export const MARK = ['LIVE', 'VALUE'].join('')

type Ask = (text: string, value: string) => Promise<unknown>

const client = createPostgresClient({ applicationName: 'nuxt-stack-test', max: 1 })
const bun = new SQL(process.env.POSTGRES_URL!, { max: 1, prepare: false })
const db = drizzle({ client })

const DRIVERS: Record<string, Ask> = {
  'postgres.js': async (text, value) => await client.unsafe(text, [value]),
  'Bun.SQL': async (text, value) => await bun.unsafe(text, [value]),
  'drizzle over postgres.js': async (text, value) => {
    const [before, after] = text.split('$1')
    return await db.execute(sql`${sql.raw(before!)}${value}${sql.raw(after!)}`)
  },
}
export const drivers = Object.keys(DRIVERS)

export async function refusalOf(driver: string, text: string, value: string): Promise<Error> {
  const error = await DRIVERS[driver]!(text, value).then(
    () => undefined,
    (reason: unknown) => reason,
  )
  if (!(error instanceof Error)) throw new Error('the statement had to fail')
  return error
}

export const closeDrivers = (): Promise<unknown> => Promise.all([client.end(), bun.close()])

const JSON_SYNTAX = 'invalid input syntax for type json'
const PLPGSQL = `create or replace function pg_temp.reads(text) returns int language plpgsql as
  'declare n int; begin execute format(''select %L::int'', $1) into n; return n; end'`

/** For functions that live as long as the connection. */
export const prepareDrivers = (): Promise<unknown> => Promise.all([client.unsafe(PLPGSQL), bun.unsafe(PLPGSQL)])

/** The statement, the value and the message without it. */
export const REFUSALS: [name: string, text: string, value: string, told: string][] = [
  ['a number', 'select $1::int', MARK, 'invalid input syntax for type integer: "[Filtered]"'],
  ['too big', 'select $1::text::int', '375290000001', 'value "[Filtered]" is out of range for type integer'],
  ['too big a fraction', 'select $1::text::float8', '1e400', '"[Filtered]" is out of range for type double precision'],
  ['uuid', 'select $1::text::uuid', MARK, 'invalid input syntax for type uuid: "[Filtered]"'],
  ['array', 'select $1::text::int[]', MARK, 'malformed array literal: "[Filtered]"'],
  ['range', 'select $1::text::int4range', MARK, 'malformed range literal: "[Filtered]"'],
  ['a day', 'select $1::text::date', '1999-99-91', 'date/time field value out of range: "[Filtered]"'],
  [
    'a day of numbers',
    'select make_date(1999, $1::text::int, 91)',
    '77',
    'date field value out of range: "[Filtered]"',
  ],
  ['a word for a day', `select to_timestamp($1::text, 'Mon')`, MARK, 'invalid value "[Filtered]"'],
  ['a word longer than a title', `select to_timestamp($1::text, 'Mon')`, MARK.repeat(30), 'invalid value "[Filtered]"'],
  ['time zone', 'select now() at time zone $1::text', MARK, 'time zone "[Filtered]" not recognized'],
  ['json', 'select $1::text::json', `{"key":${MARK}}`, JSON_SYNTAX],
  ['json cut short', 'select $1::text::jsonb', `{"key":"${MARK}"`, JSON_SYNTAX],
  [
    'a null character in jsonb',
    'select $1::text::jsonb',
    String.raw`{"key":"${MARK}\u0000"}`,
    'unsupported Unicode escape sequence',
  ],
  ['xml', 'select $1::text::xml', `<a>${MARK}</b>`, 'invalid XML content'],
  [
    'a key met twice',
    'select json_object_agg_unique($1::text, 1) from generate_series(1, 2)',
    MARK,
    'duplicate JSON object key value: "[Filtered]"',
  ],
  [
    'a statement a function has put together',
    'select pg_temp.reads($1::text)',
    MARK,
    'invalid input syntax for type integer: "[Filtered]"',
  ],
]

/** What of the value the database repeats. */
export const repeated = (value: string): string => (value === '77' ? '1999-77-91' : value.includes(MARK) ? MARK : value)

/** Values that look like the end of themselves. Each of their pieces carries the mark. */
export const HARD_VALUES: [name: string, value: string][] = [
  ['quotes', `${MARK} "${MARK}" ${MARK}, "${MARK}": ${MARK}`],
  ['line breaks', `${MARK}\n${MARK} "${MARK}"\n\n  name: ${MARK}\r\n${MARK}`],
  ['json', JSON.stringify({ name: MARK, inner: JSON.stringify({ phone: MARK, list: [MARK] }), last: `\\${MARK}\\` })],
  ['5,000 characters', `${MARK} "x" `.repeat(320)],
  ['control characters', `${MARK}\u001B[31m${MARK}\t\u0007$&${MARK}`],
  [
    'lines of a stack',
    `${MARK}\n    at ${MARK} (/srv/${MARK}.js:1:2)\n    at ${MARK} (${MARK})\n    at /srv/${MARK}.js:3:4`,
  ],
]
