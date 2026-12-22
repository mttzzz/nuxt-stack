/* База не ответила — или это ошибка в коде чтения сессии? По `name` и `code`, без `instanceof`: драйвер и drizzle у каждого проекта свои,
   и импорт их классов потянул бы их всем. */

const CAUSE_DEPTH = 5

const DATABASE_ERRORS: ReadonlySet<string> = new Set(['DrizzleQueryError', 'PostgresError'])

/* SQLSTATE; сеть и DNS; ярлыки postgres.js и Bun.SQL. */
const DATABASE_CODES: readonly RegExp[] = [
  /^(?=.*\d)[0-9A-Z]{5}$/u,
  /^(?:ECONN[A-Z]+|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN)$/u,
  /^(?:CONNECT(?:ION)?_[A-Z]+|QUERY_TIMEOUT|ERR_POSTGRES_\w+)$/u,
]

/** Причина — база: ищет вниз по цепочке `cause`, обёрток сверху бывает несколько. */
export function isDatabaseFailure(error: unknown): boolean {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    const code = 'code' in link && typeof link.code === 'string' ? link.code : ''
    if (DATABASE_ERRORS.has(link.name) || DATABASE_CODES.some((pattern) => pattern.test(code))) return true
    link = link.cause
  }
  return false
}
