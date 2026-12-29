import type postgres from 'postgres'

/* ONE ROUND TRIP FOR A STATEMENT. Without named statements postgres.js asks the server for the type of every parameter before it sends the
   values, each time anew: two trips. What it needs the answer for is how to write a value down, and nearly every value is written in the same
   way whatever its type is. So the answer is asked for once per text, and from then on such values go along with the text at once.

   The driver has no option for it. This leans on the inside of its query (`build`, `resolve`, `reject`); where a new version has none of it,
   statements go in two trips as before. */

/** The type of a literal without a cast: the server infers what it stands for just as for a parameter without a type. */
const UNKNOWN = 705
/* Lists of `in (…)` make texts without end: neither their number nor their length may grow with the life of the process. */
const MAX_TEXTS = 1000
const MAX_TEXT_CHARS = 10_000

/* The type could have changed since it was asked for. The driver quotes a text for `json`; unquoted, the same text would be stored there as another
   value and without an error. */
const MAYBE_JSON = /^\s*(?:["[{]|(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)\s*$)/iu
const isSafeUnderAnyType = (value: unknown): value is null | boolean | number | string =>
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

/** The same client, whose `unsafe` (which is how drizzle speaks) goes in one trip from the second time on, in transactions and savepoints too. */
export function inOneTrip<Client extends Pick<postgres.Sql, 'unsafe' | 'options'>>(client: Client): Client {
  const typesOf = new Map<string, readonly number[]>()
  const { serializers } = client.options
  /* A type the driver does not know makes it read the whole of `pg_type`. */
  serializers[UNKNOWN] = String

  /** Whether the driver, had it asked, would write the value just as it is: for the type it had the last time, and for any it may have now. */
  function isPlain(value: unknown, type: number): boolean {
    if (!isSafeUnderAnyType(value)) return false
    const written = serializers[type]?.(value)
    return written === String(value) || (typeof value === 'boolean' && written === (value ? 't' : 'f'))
  }

  function hasten(text: string, query: Inside): void {
    const { values, oids } = query.build()
    if (!Array.isArray(values) || !Array.isArray(oids)) return
    const types = typesOf.get(text)
    const { resolve, reject } = query
    /* Every answer names the types, also of a statement that has not asked: a column may have changed since, and the statement still have gone well. */
    query.resolve = (result) => {
      const told = result?.statement?.types
      if (Array.isArray(told) && told.length === values.length) typesOf.set(text, told)
      if (typesOf.size > MAX_TEXTS) typesOf.delete(typesOf.keys().next().value!)
      resolve.call(query, result)
    }
    if (types === undefined || !values.every((value, index) => oids[index] !== 0 || isPlain(value, types[index]!)))
      return
    for (let index = 0; index < oids.length; index += 1) oids[index] ||= UNKNOWN
    query.reject = (error) => {
      /* It may be the type that has changed. */
      typesOf.delete(text)
      reject.call(query, error)
    }
  }

  function teach(speaker: Speaker): void {
    const { unsafe } = speaker
    Reflect.set(speaker, 'unsafe', (...given: Parameters<typeof unsafe>) => {
      const query = unsafe(...given)
      const [text, values] = given
      if (!Array.isArray(values) || values.length === 0 || text.length > MAX_TEXT_CHARS || !isInside(query))
        return query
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
