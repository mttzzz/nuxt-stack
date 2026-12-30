import { valuesIn } from '../../../postgres/refused-value.ts'
import { attempt } from './log-call.ts'

/* VALUES FROM THE REFUSALS OF POSTGRES in a printed text or an event. Where a value ends cannot be seen there: it holds quotes and line breaks
   of its own. The error object knows, so its own strings are searched for. */

/** A string that must not be told, and what is told in its place. */
export type Hidden = readonly [secret: string, told: string]

/* Bun prints the first hundred items of a list. The number of objects is a bound for a log line that was given half of the application. */
const MAX_ITEMS = 100
const MAX_OBJECTS = 10_000

/* Without running getters: the console does not run them either. `cause` and `errors` are own fields, though not enumerable. */
function partsOf(value: object): unknown[] {
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS)
  if (value instanceof Map) return [...value.keys(), ...value.values()]
  if (value instanceof Set) return [...value]
  if (ArrayBuffer.isView(value)) return []
  return Object.values(Object.getOwnPropertyDescriptors(value)).map((field): unknown => field.value)
}

/* A string inside a string, as JSON writes it and as Bun prints it: they differ in the case of control characters (`\u001b`, `\u001B`). */
const QUOTED = [JSON.stringify, (text: string) => Bun.inspect(text)] as const

/* Bun prints frames from the text of `stack`, which begins with the message: so it does with lines of somebody's stack inside the value. To a
   place without a line number it adds one, before the bracket. */
const FRAME = /^\s*(?<line>at .+?)\)?["\s]*$/gmu
const framesIn = (secret: string): Hidden[] =>
  [...secret.matchAll(FRAME)].map(({ groups }) => [groups!.line!, 'at [Filtered]'])

/** The pair itself, as it stands inside a printed string, and inside a string of that one. */
function shapesOf([secret, told]: Hidden): Hidden[] {
  return [
    [secret, told],
    ...framesIn(secret),
    ...QUOTED.flatMap((quoted) => {
      const inside = (text: string): string => quoted(text).slice(1, -1)
      return [[inside(secret), inside(told)] as const, [inside(inside(secret)), inside(inside(told))] as const]
    }),
  ]
}

/** What must not be told of the refusals anywhere inside `holder`: in fields, lists and causes. The longest first: one may contain another. */
export function hiddenIn(holder: unknown): Hidden[] {
  /* Breadcrumbs repeat one error many times. */
  const hidden = new Map<string, string>()
  /* The iteration also visits what is added along the way, and a cycle only once. */
  const reached = new Set<object>()
  const reach = (value: unknown): void => {
    if (typeof value === 'object' && value !== null && reached.size < MAX_OBJECTS) reached.add(value)
  }
  reach(holder)
  for (const value of reached) {
    for (const pair of attempt(() => valuesIn(value)) ?? []) {
      if (!hidden.has(pair[0])) for (const [secret, told] of shapesOf(pair)) hidden.set(secret, told)
    }
    for (const part of attempt(() => partsOf(value)) ?? []) reach(part)
  }
  return [...hidden].toSorted(([one], [other]) => other.length - one.length)
}

/** The text without them. */
export function withoutHidden(text: string, hidden: readonly Hidden[]): string {
  let clean = text
  for (const [secret, told] of hidden) {
    if (secret.length <= clean.length) clean = clean.replaceAll(secret, () => told)
  }
  return clean
}
