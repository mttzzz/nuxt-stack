import type { Checkout } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { type Call, findCalls, lineOf, type Source, valueEnd } from './source.ts'

/* `pgTable(…)`, `snakeCase.table(…)`, `schema.table(…)`. */
const TABLE = /\b(?:pgTable|[\w$]+\.table)\s*\(/gu
/* Таблица входа Better Auth: почта и отметка о её проверке. */
const LOGIN_COLUMNS = [/(?<![\w$.])email\s*:/u, /(?<![\w$.])emailVerified\s*:/u]

const COLUMN = String.raw`\$\{\s*[\w$]+\.email\s*\}`
const LOWERED = new RegExp(String.raw`\bsql\s*${'`'}\s*lower\(\s*${COLUMN}\s*\)\s*${'`'}`, 'u')
const CHECKED = new RegExp(
  String.raw`${COLUMN}\s*=\s*lower\(\s*${COLUMN}\s*\)|lower\(\s*${COLUMN}\s*\)\s*=\s*${COLUMN}`,
  'u',
)
const ON_COLUMN = /\.on\(\s*[\w$]+\.email\s*\)/u

/* Всё, что приписано к вызову цепочкой: `uniqueIndex('…').on(…).where(…)`. */
const chainOf = ({ code, bare }: Source, call: Call): string =>
  code.slice(call.close + 1, valueEnd(bare, call.close + 1))

/* Значение свойства `email` в объекте колонок. */
function emailColumn(source: Source, table: Call): string {
  const match = /(?<![\w$.])email\s*:/u.exec(source.bare.slice(table.open, table.close))
  if (match === null) return ''
  const start = table.open + match.index + match[0].length
  return source.code.slice(start, valueEnd(source.bare, start))
}

function isCaseSafe(source: Source, table: Call): boolean {
  const inside = (pattern: RegExp): Call[] =>
    findCalls(source, pattern).filter(({ start }) => start > table.open && start < table.close)
  const indexes = inside(/\b(?:uniqueIndex|unique)\s*\(/gu).map((call) => chainOf(source, call))
  if (indexes.some((chain) => LOWERED.test(chain))) return true
  const isUnique =
    indexes.some((chain) => ON_COLUMN.test(chain)) || /\.(?:unique|primaryKey)\s*\(/u.test(emailColumn(source, table))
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
 * Почта входа уникальна без учёта регистра. Better Auth ищет адрес строчными, а запись, заведённая мимо него как введена, не найдётся —
 * и вход заведёт второго человека с тем же ящиком.
 */
export const emailCaseGuard = defineGuard('Регистр почты', (project) => ({
  'у таблицы входа почта уникальна без учёта регистра'() {
    return project.files('server/**/*.ts').flatMap((file) => unsafeTables(project, file))
  },
}))
