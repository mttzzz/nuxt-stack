import type { Checkout } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { type Call, findCalls, lineOf, type Source, valueEnd } from './source.ts'

/* `pgTable(…)`, `snakeCase.table(…)`, `schema.table(…)`. */
const TABLE = /\b(?:pgTable|[\w$]+\.table)\s*\(/gu
/* The Better Auth sign-in table: the email and the mark that it is verified. */
const LOGIN_COLUMNS = [/(?<![\w$.])email\s*:/u, /(?<![\w$.])emailVerified\s*:/u]

const COLUMN = String.raw`\$\{\s*[\w$]+\.email\s*\}`
/* Ordering and operator class are appended to an index expression as a tail. */
const TAIL = String.raw`(?:\.\w+\([^()]*\))*$`
/* The address in lowercase: with `sql` or a custom `lower`, as in the drizzle guide. */
const LOWERED = new RegExp(
  String.raw`^(?:sql\s*${'`'}\s*lower\(\s*${COLUMN}\s*\)\s*${'`'}|lower\(\s*[\w$]+\.email\s*\))${TAIL}`,
  'u',
)
const PLAIN = new RegExp(String.raw`^[\w$]+\.email${TAIL}`, 'u')
const CHECKED = new RegExp(
  String.raw`${COLUMN}\s*=\s*lower\(\s*${COLUMN}\s*\)|lower\(\s*${COLUMN}\s*\)\s*=\s*${COLUMN}`,
  'u',
)

/* The single expression by which `uniqueIndex('…').on(…)` is unique across the whole table. A composite index
   enforces only the pair, a partial one (`.where`) only its own rows: for those the result is empty. */
function uniqueKey(source: Source, index: Call): string {
  const end = valueEnd(source.bare, index.close + 1)
  if (/\.where\s*\(/u.test(source.bare.slice(index.close + 1, end))) return ''
  const on = findCalls(source, /\.on\s*\(/gu).find(({ start }) => start > index.close && start < end)
  return on?.args.length === 1 ? (on.args[0] ?? '') : ''
}

/* The value of the `email` property in the columns object. */
function emailColumn(source: Source, table: Call): string {
  const match = /(?<![\w$.])email\s*:/u.exec(source.bare.slice(table.open, table.close))
  if (match === null) return ''
  const start = table.open + match.index + match[0].length
  return source.code.slice(start, valueEnd(source.bare, start))
}

function isCaseSafe(source: Source, table: Call): boolean {
  const inside = (pattern: RegExp): Call[] =>
    findCalls(source, pattern).filter(({ start }) => start > table.open && start < table.close)
  const keys = inside(/\b(?:uniqueIndex|unique)\s*\(/gu).map((index) => uniqueKey(source, index))
  if (keys.some((key) => LOWERED.test(key))) return true
  const isUnique =
    keys.some((key) => PLAIN.test(key)) || /\.(?:unique|primaryKey)\s*\(/u.test(emailColumn(source, table))
  return isUnique && inside(/\bcheck\s*\(/gu).some(({ args }) => CHECKED.test(args[1] ?? ''))
}

function unsafeTables(project: Checkout, file: string): string[] {
  const source = project.source(file)
  return findCalls(source, TABLE).flatMap((table) => {
    const name = /^(?<quote>["'])(?<name>\w+)\k<quote>$/u.exec(table.args[0] ?? '')?.groups?.name
    const columns = table.args[1] ?? ''
    if (name === undefined || !LOGIN_COLUMNS.every((column) => column.test(columns))) return []
    if (isCaseSafe(source, table)) return []
    return [
      `${file}:${lineOf(source.code, table.start)}: таблица «${name}» — два адреса, разные только регистром, заведут двух людей: uniqueIndex(…).on(sql\`lower(\${t.email})\`) или check email = lower(email) поверх уникального индекса`,
    ]
  })
}

/**
 * The sign-in email is unique case-insensitively. Better Auth looks up the address in lowercase, so a record
 * created bypassing it, as typed, will not be found, and sign-in will create a second person with the same
 * mailbox.
 */
export const emailCaseGuard = defineGuard('Регистр почты', (project) => ({
  'у таблицы входа почта уникальна без учёта регистра'() {
    return project.files('server/**/*.ts').flatMap((file) => unsafeTables(project, file))
  },
}))
