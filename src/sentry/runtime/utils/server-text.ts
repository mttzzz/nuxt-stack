import type { BunInspectOptions } from 'bun'

import { SECRETS, SECRET_NAME, type TextRule, applyRules } from '../../privacy.ts'
import { attempt, isPlainObject } from './log-call.ts'

/* The query of an outgoing request: it may carry keys and personal data. ofetch writes the address
   into the error text (`[POST] "address": …`), Bun into the `path` field.
   A quote inside the address is escaped. When the error text is itself printed as a string in an object
   field, all quotes in it are escaped one level deeper.
   No closing quote means the text is cut off: then up to the end. */
const REQUEST_QUERY: TextRule = [
  /(?<address>(?:\[[A-Z]+\]|\bpath:(?= \\*"\w+:\/\/)) (?<escape>\\*)"[^"?]*)\?.*?(?=(?<!\\)\k<escape>?"|$)/gsu,
  '$<address>',
]
/* A secret among the address parameters, wherever the address is: people write their own error text without quotes, and where the outgoing
   request ends cannot be seen. */
const SECRET_PARAM: TextRule = [
  new RegExp(String.raw`(?<name>[?&][\w.-]{0,80}(?:${SECRET_NAME}|\b(?:key|sig|signature))=)[^&#\s"'\\<>]+`, 'giu'),
  '$<name>[Filtered]',
]
/* `token=…` in our own text. Short "no" answers and codes are not secrets: they are what shows the cause of the failure. */
const SECRET_PAIR: TextRule = [
  new RegExp(
    String.raw`(?<name>(?<![\w.-])[\w.-]{0,80}${SECRET_NAME}=)(?!(?:undefined|null|true|false|\d{1,3})(?![\w.-]))[^&#\s"'\\<>,;)]+`,
    'giu',
  ),
  '$<name>[Filtered]',
]
/* The value of a field with a telling name in a printed object or JSON, as a string or a list.
   Escaping and truncation are as above. An empty string stays: "token is not set" is the cause of the
   failure, not a secret. A number is a secret from four digits in a row: shorter is a response code,
   with a decimal point it is a price.
   The end of an address is not a name: in `"https://…/token": 401` the response code is needed. */
const NAMED = String.raw`(?<name>${SECRET_NAME}(?<=(?:^|[\s{,"])[\w-]{1,80})\\*"?\s*:\s*)`
const NAMED_SECRETS: readonly TextRule[] = [
  [
    new RegExp(String.raw`${NAMED}\[\s*(?<escape>\\*)".*?(?:(?<!\\)\k<escape>"\s*,?\s*\]|$)`, 'gisu'),
    '$<name>$<escape>"[Filtered]$<escape>"',
  ],
  [
    new RegExp(
      String.raw`${NAMED}(?:\d{4,}(?![\w.])|(?<escape>\\*)"(?!\k<escape>").*?(?:(?<!\\)\k<escape>"|$))`,
      'gisu',
    ),
    '$<name>$<escape>"[Filtered]$<escape>"',
  ],
]
/* A database row that Postgres rejected is the `detail` field of its error: it holds a live session token. Column names stay. A value may
   contain parentheses, so the end is Postgres's own tail or the end of the string: in a field it is a quote, in bare text the end of the
   text. */
const DATABASE_ROW: readonly TextRule[] = [
  [/(?<open>(?<!\\)(?<escape>\\*)"Failing row contains \()[^]*?(?=(?<!\\)\k<escape>"|$)/gu, '$<open>[Filtered])'],
  [/(?<!")(?<open>Failing row contains \()[^]*$/gu, '$<open>[Filtered])'],
  [
    /(?<open>\bkey \((?:[^()]|\([^()]*\))*\)=\()[^]*?(?=\) (?:already exists|is not present in|is still referenced|conflicts with)|\)\.\\*"|$)/giu,
    '$<open>[Filtered]',
  ],
]
const RULES = [...SECRETS, REQUEST_QUERY, SECRET_PARAM, SECRET_PAIR, ...DATABASE_ROW, ...NAMED_SECRETS]

/** A string of an event or of the server log without secrets. `field` is the event field that holds it. */
export function cleanText(text: string, field?: string): string {
  const clean = applyRules(text, RULES)
  return field === 'path' ? clean.replace(/^(?<address>\w+:\/\/[^?]*)\?.*$/su, '$<address>') : clean
}

/* The depth the Bun console itself prints with. */
const LIKE_CONSOLE: BunInspectOptions = { depth: 2 }

/* `Bun.inspect` prints an error like all console methods except `warn`: that one has no source frame, and a
   nameless error is named `warn`. */
const SOURCE_FRAME = String.raw`(?<=^|[:[,] ) *\d+ \| .*\n(?: *\d+ \| .*\n)* *\^\n`
const FRAMES = new RegExp(SOURCE_FRAME, 'gmu')
const LIKE_WARN: readonly TextRule[] = [
  [new RegExp(`${SOURCE_FRAME}error(?=:)`, 'gmu'), 'warn'],
  [FRAMES, ''],
]

/* Printing the error itself to find out whether there is anything to hide is expensive: for the source frame
   Bun scans the build file, which takes milliseconds. Its fields as a plain object give the same text without
   the frame. `Set` iteration also visits what is added along the way, and a cycle of causes only once. */
function hasSecrets(argument: unknown): boolean {
  const values = new Set([argument])
  for (const value of values) {
    let part = value
    if (value instanceof Error && !(Bun.inspect.custom in value)) {
      const { stack, message, cause } = value
      part = Object.assign({}, Reflect.get(value, 'errors'), value, { stack, message, cause })
    }
    if (isPlainObject(part)) {
      const fields = Object.entries(part)
      for (const [, item] of fields) if (item instanceof Error) values.add(item)
      part = Object.fromEntries(fields.filter(([, item]) => !(item instanceof Error)))
    }
    const text = Bun.inspect(part, LIKE_CONSOLE)
    if (cleanText(text) !== text) return true
  }
  return false
}

/** Argument for `console[method]`: itself if nothing to hide, else the text the console would print, minus secrets. */
export function printable(argument: unknown, method: string): unknown {
  if (typeof argument === 'string') return cleanText(argument)
  if (attempt(() => hasSecrets(argument)) === false) return argument
  const text = attempt(() => cleanText(Bun.inspect(argument, LIKE_CONSOLE)))
  if (text === undefined) return argument
  return method === 'warn' ? applyRules(text, LIKE_WARN) : text
}

/**
 * A production log record as a single line: the collector splits container output on line breaks, and a search
 * by the record's text would not find its fields. There is no source frame: in production it is build code,
 * and the stack names the place of the error.
 */
export function printableLine(values: readonly unknown[]): string {
  const parts = values.map((value) => {
    /* Cleaned one by one: a truncated address has no closing quote and would take the other arguments with it. */
    if (typeof value === 'string') return cleanText(value)
    const text = attempt(() => Bun.inspect(value, { ...LIKE_CONSOLE, compact: true })) ?? '[не прочитать]'
    return cleanText(text.replace(FRAMES, ''))
  })
  return parts.join(' ').replaceAll(/\s*\n\s*/gu, String.raw`\n `)
}
