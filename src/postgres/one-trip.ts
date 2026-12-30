import type postgres from 'postgres'

/* ONE ROUND TRIP FOR A STATEMENT. Without named statements postgres.js asks the server for the type of every parameter before it sends the
   values, each time anew: two trips. What it needs the answer for is how to write a value down, and nearly every value is written in the same
   way whatever its type is. So the answer is asked for once per text, and from then on such values go along with the text at once.

   The driver has no option for it. This leans on the inside of its query (`build`, `resolve`, `reject`); where a new version has none of it,
   statements go in two trips as before.

   What was heard may be out of date: a column has changed its type, or the text means another table under another `search_path`. A text for a
   column that is `json` by now is then refused once with `22P02`, and asked for anew; under two such paths in turn, at every change from one to
   the other. `client.batch` takes the query apart by itself, so such a refusal there repeats until the text has been sent without it. */

/** The type of a literal without a cast: the server infers what it stands for just as for a parameter without a type. */
const UNKNOWN = 705
/* Lists of `in (…)` make texts without end: neither their number nor their length may grow with the life of the process. */
const MAX_TEXTS = 1000
const MAX_TEXT_CHARS = 10_000

/* The type could have changed since it was asked for. The driver quotes a text for `json`; unquoted, the same text would be stored there as another
   value and without an error. A number has one such case left, right after a column of numbers has become one of dates: of six to eleven digits
   (`20260102`), or with three decimals (`389.353`), it may be read there as a date and not as milliseconds. Ids look the same, so they are not
   kept from their one trip for it. */
const MAYBE_JSON = /^\s*(?:["[{]|(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)\s*$)/iu
const isWrittenAlike = (value: unknown): value is null | boolean | number | string =>
  value === null ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (typeof value === 'string' && !MAYBE_JSON.test(value))

/** The driver's query, of which its types tell nothing. */
interface Inside {
  build: () => { values: readonly unknown[]; oids: number[] }
  resolve: (result: { statement?: { types?: unknown } }) => void
  reject: (error: unknown) => void
}
const isInside = (query: object): query is Inside =>
  ['build', 'resolve', 'reject'].every((name) => typeof Reflect.get(query, name) === 'function')

type Speaker = Pick<postgres.Sql, 'unsafe'>
type Work = (inner: Speaker) => unknown

/** The types the server has named for a text. They hold for the same `given` ones alone, those that came with the values: of `values ($1), ($2)`
 *  the second takes after the first. */
interface Heard {
  given: readonly number[]
  types: readonly number[]
}

/** The same client, whose `unsafe` (which is how drizzle speaks) goes in one trip from the second time on, in transactions and savepoints too. */
export function inOneTrip<Client extends Pick<postgres.Sql, 'unsafe' | 'options'>>(client: Client): Client {
  const heard = new Map<string, Heard>()
  const { serializers } = client.options
  /* A type the driver does not know makes it read the whole of `pg_type`. */
  serializers[UNKNOWN] = String

  /** Whether the driver, had it asked, would write the value just as it is. */
  function isPlain(value: unknown, type: number): boolean {
    if (!isWrittenAlike(value)) return false
    const written = serializers[type]?.(value)
    return written === String(value) || (typeof value === 'boolean' && written === (value ? 't' : 'f'))
  }

  function hasten(text: string, query: Inside): void {
    if (text.length > MAX_TEXT_CHARS) return
    const built = query.build()
    const { values, oids } = built
    const last = heard.get(text)
    const isSame = last?.given.length === oids.length && last.given.every((type, index) => type === oids[index])
    const known = isSame ? last : undefined
    const given = known?.given ?? oids
    const { resolve, reject } = query
    /* Every answer names the types, also of a statement that has not asked: a column may have changed since, and the statement still have gone well. */
    query.resolve = (result) => {
      const told = result?.statement?.types
      if (Array.isArray(told) && told.length === oids.length) heard.set(text, { given, types: told })
      if (heard.size > MAX_TEXTS) heard.delete(heard.keys().next().value!)
      resolve.call(query, result)
    }
    if (!known || !values.every((value, index) => given[index] !== 0 || isPlain(value, known.types[index]!))) return
    built.oids = given.map((type) => type || UNKNOWN)
    query.reject = (error) => {
      /* It may be the type that has changed. */
      heard.delete(text)
      reject.call(query, error)
    }
  }

  function teach(speaker: Speaker): void {
    const { unsafe } = speaker
    Reflect.set(speaker, 'unsafe', (...given: Parameters<typeof unsafe>) => {
      const query = unsafe(...given)
      const [text, values] = given
      if (!Array.isArray(values) || values.length === 0 || !isInside(query)) return query
      try {
        hasten(text, query)
      } catch {
        /* A value that cannot be sent, of which the driver tells in its own time, or an inside that has changed. */
      }
      return query
    })
    for (const name of ['begin', 'savepoint'] as const) {
      const open: unknown = Reflect.get(speaker, name)
      if (typeof open !== 'function') continue
      Reflect.set(speaker, name, (...given: unknown[]): unknown => {
        const work = given.at(-1)
        if (typeof work !== 'function') return open(...given)
        const taught: Work = (inner) => {
          teach(inner)
          return work(inner)
        }
        return open(...given.slice(0, -1), taught)
      })
    }
  }
  teach(client)
  return client
}
