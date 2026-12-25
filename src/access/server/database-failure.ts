/* Did the database fail to respond, or is this a bug in the session reading code? By `name` and `code`,
   without `instanceof`: each project has its own driver and drizzle, and importing their classes would pull
   them into all projects. */

const CAUSE_DEPTH = 5

const DATABASE_ERRORS: ReadonlySet<string> = new Set(['DrizzleQueryError', 'PostgresError'])

/* SQLSTATE; network and DNS; postgres.js and Bun.SQL labels. */
const DATABASE_CODES: readonly RegExp[] = [
  /^(?=.*\d)[0-9A-Z]{5}$/u,
  /^(?:ECONN[A-Z]+|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN)$/u,
  /^(?:CONNECT(?:ION)?_[A-Z]+|QUERY_TIMEOUT|ERR_POSTGRES_\w+)$/u,
]

/** The cause is the database: searches down the `cause` chain, there can be several wrappers on top. */
export function isDatabaseFailure(error: unknown): boolean {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    const code = 'code' in link && typeof link.code === 'string' ? link.code : ''
    if (DATABASE_ERRORS.has(link.name) || DATABASE_CODES.some((pattern) => pattern.test(code))) return true
    link = link.cause
  }
  return false
}
