/* OPERATION KEY ON THE SERVER. The browser resends a POST on its own, and a person retries after "unknown whether it went through": a retry
   must get the outcome of the first attempt, not do the work a second time. The `(userId, route, key)` row is claimed before the work
   in a separate short transaction, so no database connection is held during calls to external APIs, and a retry on another pod finds it. */

import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import { and, type AnyRelations, eq, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { HTTPError } from 'nitro/h3'

import { createAppError } from '../errors/server.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { EXPIRED, withDeadline } from '../server/deadline.ts'
import { KEY_HEADER, OUTCOME_HEADER } from './headers.ts'
import { operations, type Refusal } from './schema.ts'

const logger = createLogger('operations')

/* The key goes into the table's primary key. */
const MAX_KEY_LENGTH = 200
const WAIT_MS = 30_000
const HEARTBEAT_MS = 3_000
/* Five missed heartbeats: a busy event loop or a queue in the pool must not make a live attempt look dead. */
const STALE_SECONDS = 15
const SWEEP_EVERY_MS = 60_000

/** A drizzle database on top of postgres.js or Bun.SQL. */
export type OperationsDatabase = Pick<
  PgAsyncDatabase<PgQueryResultHKT, AnyRelations>,
  'execute' | 'insert' | 'select' | 'transaction' | 'update'
>

type TransactionOf<Db extends OperationsDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Everything the key needs from an event: an h3 event, a `nuxt/server` event and one built by hand in a test all fit. */
export interface OperationEvent {
  readonly req: { readonly method: string; readonly url: string; readonly headers: Headers }
  readonly url?: URL
  readonly res: { readonly headers: Headers; readonly errHeaders?: Headers }
}

interface RequestOptions {
  userId: string
  /** The body the endpoint read: same key with a different one is a 409.
   * An upload (multipart) doesn't need it, its `content-length` is compared. */
  body?: unknown
  /** How long a retry waits for the first attempt, 30 seconds by default. */
  waitMs?: number
}

/* Without `reply` the database holds only "done", and the response is what `run` returned. With `reply` that value is stored, and `reply`
   builds the response every time. */
type Reply<Ref, T> = (ref: Ref) => T | Promise<T>

export interface RunOnce {
  <Ref, T>(
    event: OperationEvent,
    options: RequestOptions & { run: () => Promise<Ref>; reply: Reply<Ref, T> },
  ): Promise<T>
  <T>(event: OperationEvent, options: RequestOptions & { run: () => Promise<T> }): Promise<T>
}

export interface RunOnceInTransaction<Tx> {
  <Ref, T>(
    event: OperationEvent,
    options: RequestOptions & { run: (tx: Tx) => Promise<Ref>; reply: Reply<Ref, T> },
  ): Promise<T>
  <T>(event: OperationEvent, options: RequestOptions & { run: (tx: Tx) => Promise<T> }): Promise<T>
}

export interface ReplayOperation {
  <Ref, T>(
    event: OperationEvent,
    options: { userId: string; reply: Reply<Ref, T>; waitMs?: number },
  ): Promise<T | undefined>
  <T = unknown>(event: OperationEvent, options: { userId: string; waitMs?: number }): Promise<T | undefined>
}

export interface Operations<Db extends OperationsDatabase> {
  /** `run` once per key. Without a key, `run` and `reply` back to back. */
  runOnce: RunOnce
  /** Work in our own database only: the key row and the work are in one transaction, so there is never an unknown outcome. */
  runOnceInTransaction: RunOnceInTransaction<TransactionOf<Db>>
  /** The outcome of a claimed key before reading the body and before one's own queue; `undefined`: the key is free or there is none. */
  replayOperation: ReplayOperation
}

/* A refusal after which the key is spent: a retry with it would get the same thing. Anything without this mark
   the tab retries with the same key: a session 503, a rate limit, a database failure: the first attempt
   may have already done the work. The response is marked, not the error: the error itself, its group in
   Sentry and `cause` stay as they are. */
function asOutcome<E>(event: OperationEvent, error: E): E {
  /* In a built server `errHeaders` is always there, on a `nuxt/server` event too: its type just doesn't mention them. */
  const { errHeaders, headers } = event.res
  ;(errHeaders ?? headers).set(OUTCOME_HEADER, 'final')
  return error
}

/** The request's operation key: the app's own service, idempotent by id, can use the same one. */
export function operationKey(event: OperationEvent): string | undefined {
  const key = event.req.headers.get(KEY_HEADER)
  if (!key) return undefined
  if (key.length > MAX_KEY_LENGTH) {
    throw asOutcome(
      event,
      createAppError({ statusCode: 400, message: 'Негодный ключ операции', code: 'OPERATION_KEY_INVALID' }),
    )
  }
  return key
}

const conflict = (code: string, message: string) => createAppError({ statusCode: 409, code, message })
const stillRunning = () => conflict('OPERATION_RUNNING', 'Это действие ещё выполняется, подождите')
const outcomeUnknown = () =>
  conflict('OPERATION_UNKNOWN', 'Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять')

function refusalOf(error: unknown): Refusal {
  if (HTTPError.isError(error) && !error.unhandled) {
    const { data } = error
    const code = typeof data === 'object' && data !== null && 'code' in data ? data.code : undefined
    return { status: error.status, message: error.message, ...(typeof code === 'string' && { code }) }
  }
  /* A failure of the code or of a foreign API: its text is not meant for people and is not written to the database. */
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Произошла внутренняя ошибка. Попробуйте позже.' }
}

const replayed = ({ status, message, code }: Refusal) =>
  createAppError({ statusCode: status, message, ...(code !== undefined && { code }) })

interface Row {
  userId: string
  route: string
  key: string
}

/* The route is the method and address as is: one key on two different writes means two different actions. */
function rowOf(event: OperationEvent, userId: string, key: string): Row {
  const { pathname, search } = event.url ?? new URL(event.req.url)
  return { userId, route: `${event.req.method} ${pathname}${search}`, key }
}

const idOf = ({ userId, route, key }: Row): string => JSON.stringify([userId, route, key])

const matching = ({ userId, route, key }: Row) =>
  and(eq(operations.userId, userId), eq(operations.route, route), eq(operations.key, key))

/* What distinguishes one request body from another. */
interface Print {
  bodyLength: number | null
  boundaryLength: number
  bodyHash: string | null
}

function printOf(event: OperationEvent, body: unknown): Print {
  const { headers } = event.req
  const length = headers.get('content-length')
  const boundary = /boundary="?(?<boundary>[^";]+)/u.exec(headers.get('content-type') ?? '')?.groups?.boundary
  return {
    /* If the endpoint specifies the body, that is what gets compared:
       the real one may hold a secret, and its length would reveal something about it. */
    bodyLength: length === null || body !== undefined ? null : Number(length),
    boundaryLength: boundary?.length ?? 0,
    bodyHash: body === undefined ? null : createHash('sha256').update(JSON.stringify(body)).digest('hex'),
  }
}

/* Firefox builds a new multipart boundary every time, not always of the same length: then body lengths cannot be compared. */
function isOtherBody(stored: Print, sent: Print): boolean {
  if (stored.bodyHash !== null && sent.bodyHash !== null && stored.bodyHash !== sent.bodyHash) return true
  if (stored.boundaryLength !== sent.boundaryLength) return false
  return stored.bodyLength !== null && sent.bodyLength !== null && stored.bodyLength !== sent.bodyLength
}

/* `false` means the key is already taken. An insert that conflicts with another transaction's uncommitted row
   waits for that transaction to end. */
async function claim(db: Pick<OperationsDatabase, 'insert'>, row: Row, print: Print): Promise<boolean> {
  const inserted = await db
    .insert(operations)
    .values({ ...row, ...print, state: 'running' })
    .onConflictDoNothing()
    .returning({ key: operations.key })
  return inserted.length > 0
}

/* Response types are not distinguished inside: the signatures of `RunOnce` and its neighbors enforce them. */
interface Call {
  userId: string
  body?: unknown
  waitMs?: number
  reply?: (ref: unknown) => unknown
}

/* What is stored from `run` for an endpoint with `reply`. The first attempt's `reply` gets the same thing a retry will get. */
function roundTrip(ref: unknown): { ref?: unknown } {
  return JSON.parse(JSON.stringify({ ref }))
}

/* SQLSTATE: postgres.js has it in `code`, Bun.SQL in `errno`, drizzle wraps the driver error in `cause`. */
function isLockTimeout(error: unknown): boolean {
  let current = error
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (('code' in current && current.code === '55P03') || ('errno' in current && current.errno === '55P03'))
      return true
    current = current.cause
  }
  return false
}

/* A deliberate refusal by `reply` ("the record has been deleted") is also an outcome: the work behind the key is done,
   and a retry with it would get the refusal again. A failure or a 5xx is not: the next attempt may well manage to read. */
async function answer(event: OperationEvent, reply: NonNullable<Call['reply']>, ref: unknown): Promise<unknown> {
  try {
    return await reply(ref)
  } catch (error) {
    throw HTTPError.isError(error) && !error.unhandled && error.status < 500 ? asOutcome(event, error) : error
  }
}

/**
 * Operation keys in the project's database; the table is created by `operationsSchema` from `/operations/migrate`.
 *
 *     export const { runOnce, runOnceInTransaction, replayOperation } = createOperations({ db })
 */
export function createOperations<Db extends OperationsDatabase>({ db }: { db: Db }): Operations<Db> {
  /* This process's attempts: a retry gets the response from here, and without `reply` there is nowhere else to get it. */
  const running = new Map<string, Promise<unknown>>()
  const inTransaction = new Map<string, Promise<unknown>>()
  let sweptAt = Number.NEGATIVE_INFINITY

  /* Rows live for a day. The package has no scheduler: whoever claims a key cleans up,
     at most once a minute and no more than a thousand rows. */
  async function sweep(): Promise<void> {
    if (performance.now() - sweptAt < SWEEP_EVERY_MS) return
    sweptAt = performance.now()
    try {
      await db.execute(sql`
        delete from ${operations} where ctid = any(array(
          select ctid from ${operations} where ${operations.createdAt} < now() - interval '24 hours' limit 1000))`)
    } catch (error) {
      logger.warn('старые ключи операций не удалены', error)
    }
  }

  async function read(row: Row) {
    const [found] = await db
      .select({
        bodyLength: operations.bodyLength,
        boundaryLength: operations.boundaryLength,
        bodyHash: operations.bodyHash,
        state: operations.state,
        result: operations.result,
        failure: operations.failure,
        stale: sql<boolean>`${operations.heartbeatAt} < now() - make_interval(secs => ${STALE_SECONDS})`,
      })
      .from(operations)
      .where(matching(row))
    return found
  }

  /* The work is already done or has already refused: an outcome that failed to be written is no reason to fail the response. A retry
     will see an attempt that went silent and get "unknown". */
  async function save(row: Row, outcome: Partial<typeof operations.$inferInsert>): Promise<void> {
    try {
      await db.update(operations).set(outcome).where(matching(row))
    } catch (error) {
      logger.warn('итог операции не записан', error)
    }
  }

  /* A `run` that fails outside a transaction is the key's recorded outcome, deliberate or not: a retry with the key would only get it. */
  async function execute(
    event: OperationEvent,
    row: Row,
    run: () => Promise<unknown>,
    keepRef: boolean,
  ): Promise<unknown> {
    const heartbeat = setInterval(() => {
      void db
        .update(operations)
        .set({ heartbeatAt: sql`now()` })
        .where(matching(row))
        .catch(() => undefined)
    }, HEARTBEAT_MS)
    try {
      let value: unknown
      try {
        value = await run()
      } catch (error) {
        await save(row, { state: 'failed', failure: refusalOf(error) })
        throw asOutcome(event, error)
      }
      const result = keepRef ? roundTrip(value) : undefined
      await save(row, { state: 'done', result })
      return result ? result.ref : value
    } finally {
      clearInterval(heartbeat)
    }
  }

  async function settled(
    event: OperationEvent,
    row: Row,
    attempt: Promise<unknown>,
    deadline: number,
  ): Promise<unknown> {
    let value: unknown
    try {
      value = await withDeadline(attempt, deadline - performance.now())
    } catch (error) {
      /* Only a recorded refusal from `run` is the key's outcome: a failure after `run` did not undo the work. */
      const refusal = replayed(refusalOf(error))
      throw (await read(row))?.state === 'failed' ? asOutcome(event, refusal) : refusal
    }
    if (value === EXPIRED) throw stillRunning()
    return value
  }

  /* The key is taken: the first attempt decides the outcome, a retry only waits for it. */
  async function repeat(
    event: OperationEvent,
    row: Row,
    print: Print,
    { reply, waitMs = WAIT_MS }: Pick<Call, 'reply' | 'waitMs'>,
    sibling = running.get(idOf(row)),
  ): Promise<unknown> {
    const deadline = performance.now() + waitMs
    const poll = async (pause: number): Promise<unknown> => {
      const found = await read(row)
      /* Only the daily cleanup could have removed the row. */
      if (!found) throw asOutcome(event, outcomeUnknown())
      if (isOtherBody(found, print)) {
        const reused = conflict('OPERATION_KEY_REUSED', 'Под этим ключом уже отправляли другие данные')
        /* While the first one is alive, we don't release the key: with a new key a second one would run next to it. */
        throw found.state === 'running' && !found.stale ? reused : asOutcome(event, reused)
      }
      const attempt = running.get(idOf(row)) ?? sibling
      if (attempt && (found.state === 'running' || !reply)) {
        const value = await settled(event, row, attempt, deadline)
        return reply ? answer(event, reply, value) : value
      }
      if (found.state === 'done') {
        if (reply) return answer(event, reply, found.result?.ref)
        throw asOutcome(event, conflict('OPERATION_DONE', 'Действие уже выполнено'))
      }
      if (found.state === 'failed') throw asOutcome(event, replayed(found.failure!))
      if (found.stale) throw asOutcome(event, outcomeUnknown())
      const left = deadline - performance.now()
      if (left <= 0) throw stillRunning()
      await sleep(Math.min(pause, left))
      return poll(Math.min(pause * 1.5, 1_000))
    }
    return poll(100)
  }

  async function runOnce(
    event: OperationEvent,
    { userId, body, waitMs, run, reply }: Call & { run: () => Promise<unknown> },
  ): Promise<unknown> {
    const key = operationKey(event)
    if (key === undefined) {
      const value = await run()
      return reply ? reply(value) : value
    }
    const row = rowOf(event, userId, key)
    const print = printOf(event, body)
    const id = idOf(row)
    const sibling = running.get(id)
    await sweep()
    if (!(await claim(db, row, print))) return repeat(event, row, print, { reply, waitMs }, sibling)

    const attempt = execute(event, row, run, reply !== undefined)
    running.set(id, attempt)
    void attempt.finally(() => running.delete(id)).catch(() => undefined)
    const value = await attempt
    return reply ? answer(event, reply, value) : value
  }

  /* A failed `run` does not release the key here: the transaction rolled back, and a repeat with this key
     executes it anew, while an interrupted COMMIT may also have gone through. */
  async function runOnceInTransaction(
    event: OperationEvent,
    { userId, body, waitMs = WAIT_MS, run, reply }: Call & { run: (tx: TransactionOf<Db>) => Promise<unknown> },
  ): Promise<unknown> {
    const key = operationKey(event)
    if (key === undefined) {
      const value = await db.transaction((tx) => run(tx))
      return reply ? reply(value) : value
    }
    const row = rowOf(event, userId, key)
    const print = printOf(event, body)
    const id = idOf(row)
    const sibling = inTransaction.get(id)
    await sweep()

    const taken = Symbol('taken')
    const attempt = db.transaction(async (tx) => {
      /* The first one with this key is still in its transaction: the insert waits for it to end on the unique index
         and holds a pool connection. If it rolls back, the key is ours. */
      await tx.execute(sql`select set_config('lock_timeout', ${String(waitMs)}, true)`)
      const claimed = await claim(tx, row, print).catch((error: unknown) => {
        throw isLockTimeout(error) ? stillRunning() : error
      })
      if (!claimed) return taken
      /* The deadline limits only the wait for the key, not the locks of the work itself. */
      await tx.execute(sql`set local lock_timeout to default`)
      const value = await run(tx)
      const result = reply ? roundTrip(value) : undefined
      await tx.update(operations).set({ state: 'done', result }).where(matching(row))
      return result ? result.ref : value
    })
    if (!sibling) {
      inTransaction.set(id, attempt)
      void attempt.finally(() => inTransaction.delete(id)).catch(() => undefined)
    }
    const value = await attempt
    if (value !== taken) return reply ? answer(event, reply, value) : value

    if (!reply && sibling) {
      /* Its transaction could have rolled back: then the row is not its own. */
      const first = await sibling.catch(() => taken)
      if (first !== taken) return first
    }
    return repeat(event, row, print, { reply, waitMs })
  }

  async function replayOperation(
    event: OperationEvent,
    { userId, reply, waitMs }: Pick<Call, 'userId' | 'reply' | 'waitMs'>,
  ): Promise<unknown> {
    const key = operationKey(event)
    if (key === undefined) return undefined
    const row = rowOf(event, userId, key)
    const sibling = running.get(idOf(row))
    if (!(await read(row))) return undefined
    return repeat(event, row, printOf(event, undefined), { reply, waitMs }, sibling)
  }

  return { runOnce, runOnceInTransaction, replayOperation }
}
