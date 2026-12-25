/* A CONNECTION DROP THAT RESOLVES ON ITS OWN: Postgres stop and start, primary switchover, PgBouncer rollout.
   The caller uses this sign to decide whether to make noise immediately. No dependencies: the module is used by
   both the job bus on Bun.SQL and the code on postgres.js. */

/* Drivers put the cause sometimes in the code, sometimes only in the text. PgBouncer returns
   `server login has been failing` from its cache of a failed login while Postgres is switching over. */
const TRANSIENT_FRAGMENTS: readonly string[] = [
  'server shutting down',
  'connection closed',
  'failed to connect',
  'connection refused',
  'connection terminated',
  'connection reset',
  'terminating connection due to administrator command',
  'the database system is shutting down',
  'the database system is starting up',
  'the database system is in recovery mode',
  'server closed the connection unexpectedly',
  'server conn crashed',
  'server login has been failing',
  'econnrefused',
  'econnreset',
  'epipe',
]

/* SQLSTATE is in `code` in postgres.js and in `errno` in Bun.SQL: there `code` is taken by the transport label. */
const TRANSIENT_CODES: Readonly<Record<string, true>> = {
  ERR_POSTGRES_CONNECTION_CLOSED: true,
  ERR_POSTGRES_CONNECTION_REFUSED: true,
  ERR_POSTGRES_CONNECTION_TIMEOUT: true,
  CONNECTION_CLOSED: true,
  CONNECTION_ENDED: true,
  CONNECTION_DESTROYED: true,
  CONNECT_TIMEOUT: true,
  EAI_AGAIN: true,
  ECONNREFUSED: true,
  ECONNRESET: true,
  EHOSTUNREACH: true,
  ENETUNREACH: true,
  ENOTFOUND: true,
  EPIPE: true,
  ETIMEDOUT: true,
  '57P01': true,
  '57P02': true,
  '57P03': true,
}
const CONNECTION_EXCEPTION = /^08[0-9A-Z]{3}$/u
const SQLSTATE = /^[0-9A-Z]{5}$/u

/* A credentials failure and overload will not resolve on their own, although PgBouncer sends them with the same
   08P01 as a drop: such text in any link of the chain outweighs both the code and transient text next to it. */
const PERMANENT_FRAGMENTS: readonly string[] = [
  'password authentication failed',
  'too many clients',
  'no more connections allowed',
]

/* The error itself and three nested causes: wrappers are short, and the ceiling prevents looping on a cyclic `cause`. */
const CHAIN_LENGTH = 4

/* An error can also be a plain object (that is how pg-boss sends them) or a foreign value with a throwing
   getter: one unreadable field must not hide the others. */
function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined
  try {
    return Reflect.get(value, key)
  } catch {
    return undefined
  }
}

function textOf(value: unknown): string {
  const message = typeof value === 'string' ? value : fieldOf(value, 'message')
  return typeof message === 'string' ? message.toLowerCase() : ''
}

function isTransientLink(link: unknown, text: string): boolean {
  const codes = [fieldOf(link, 'code'), fieldOf(link, 'errno')].filter((code) => typeof code === 'string')
  if (codes.some((code) => Object.hasOwn(TRANSIENT_CODES, code) || CONNECTION_EXCEPTION.test(code))) return true
  /* The server response quotes the query's values: a user could also have written «connection reset» in it. */
  if (codes.some((code) => SQLSTATE.test(code))) return false
  return TRANSIENT_FRAGMENTS.some((fragment) => text.includes(fragment))
}

/** A connection error with Postgres or the pooler that resolves on its own. Checks `code`, `errno`, the text and
 *  the `cause` chain; any value that could not be read is not transient. Does not throw: it is on the error
 *  handling path. */
export function isTransientPgError(error: unknown): boolean {
  let transient = false
  let link = error
  for (let depth = 0; depth < CHAIN_LENGTH && link !== undefined && link !== null; depth += 1) {
    const text = textOf(link)
    /* The DrizzleQueryError text is the query itself with its parameters; the cause is in its `cause`. */
    if (!text.startsWith('failed query:')) {
      if (PERMANENT_FRAGMENTS.some((fragment) => text.includes(fragment))) return false
      transient ||= isTransientLink(link, text)
    }
    link = fieldOf(link, 'cause')
  }
  return transient
}

const QUIET_MS = 60_000

/** A minute of silence for connection drops. An episode is opened by a drop that arrives a minute or more after
 *  the previous one; the silence is counted from the episode's start, so a prolonged failure is not hidden.
 *  Called on every drop, even if the limiter will swallow the line: an episode ends on quiet, not on the number
 *  of records. */
export function createTransientGate(): () => boolean {
  let episode: { start: number; last: number } | undefined
  return () => {
    const now = Date.now()
    if (episode === undefined || now - episode.last >= QUIET_MS) episode = { start: now, last: now }
    episode.last = now
    return now - episode.start < QUIET_MS
  }
}
