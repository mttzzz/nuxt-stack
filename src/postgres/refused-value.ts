/* THE VALUE IN A REFUSAL. An error of class 22 quotes what Postgres could not read or store (`invalid input syntax for type integer: "…"`):
   words and phone numbers of people. The rest of the sentence is the cause of the failure and stays. */

const DATA_EXCEPTION = /^22[0-9A-Z]{3}$/u
/* From the first quote to the last: a value holds quotes of its own, and Postgres does not escape them. `make_date` tells its date without
   quotes. */
const VALUE = /"[^]*"|(?<=: )-?\d[\d:. -]*$/u
const FILTERED = '[Filtered]'
/** What stands in place of a value and is the cause itself, not a secret. */
export const NO_VALUE = String.raw`(?:undefined|null|true|false|NaN|\[object Object\])?`
const QUOTED_NO_VALUE = new RegExp(`^"${NO_VALUE}"$`, 'u')

/* postgres.js has SQLSTATE in `code`, Bun.SQL in `errno`. */
const isDataException = (error: object): boolean =>
  ['code', 'errno'].some((name) => {
    const state: unknown = Reflect.get(error, name)
    return typeof state === 'string' && DATA_EXCEPTION.test(state)
  })

const hasMessage = (error: object): error is { message: unknown } => 'message' in error

/** The message of this very error, not of its cause, without the value Postgres quotes in it. */
export function messageOf(error: { message: unknown }): string {
  const message = String(error.message)
  if (!isDataException(error)) return message
  return message.replace(VALUE, (value) => (QUOTED_NO_VALUE.test(value) ? value : `"${FILTERED}"`))
}

/* The lines of a broken JSON or XML, and the text of a statement a function has put together. */
const TOLD_NOWHERE = ['detail', 'where', 'internal_query', 'internalQuery'] as const

/** The strings of an error that hold a value, each with what is told in its place. */
export function valuesIn(error: object): [secret: string, told: string][] {
  if (!isDataException(error)) return []
  const found: [string, string][] = TOLD_NOWHERE.map((name) => [String(Reflect.get(error, name) ?? ''), FILTERED])
  if (hasMessage(error)) found.push([String(error.message), messageOf(error)])
  return found.filter(([secret, told]) => secret !== '' && secret !== told)
}
