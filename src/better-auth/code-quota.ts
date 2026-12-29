/* LIMIT ON CODE EMAILS PER ADDRESS. The Better Auth limiter counts requests from one IP and knows nothing
   about the recipient: from many IPs someone else's mailbox gets flooded with emails from our domain,
   and each new code is more attempts to guess it. */

import { createHash } from 'node:crypto'

import { type AnyRelations, inArray, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { hasSqlState } from '../postgres/sql-state.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { say } from '../words/sign-in/index.ts'
import { codeQuotas } from './code-quota-table.ts'
import { codeRequestAddress } from './code-request.ts'

const HOUR = 60 * 60
const DAY = 24 * HOUR
/* We keep no more addresses than this in memory: anyone at all can send them. */
const MAX_WINDOWS = 20_000

const logger = createLogger('code-quota')

/** What is needed from the ioredis client. */
export interface QuotaRedis {
  incr: (key: string) => Promise<number>
  expire: (key: string, seconds: number, mode: 'NX') => Promise<number>
  ttl: (key: string) => Promise<number>
}

/** The project's drizzle instance. */
export type QuotaDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'select' | 'insert' | 'delete'>

/**
 * Where the counter shared by all pods is kept: in Redis (`prefix` is the project's own name) or in the
 * database, where the `codeQuotaSchema` migrator step installs the table. Without it each pod counts on
 * its own, and starts over after a rollout.
 */
type SharedCounter =
  | { redis?: { client: () => QuotaRedis; prefix: string }; db?: never }
  | { redis?: never; db?: QuotaDatabase }

export type CodeQuotaOptions = SharedCounter & { perHour?: number; perDay?: number }

/** Context of the Better Auth `before` hook. */
export interface CodeQuotaContext {
  path?: string
  body?: unknown
  error: (
    status: 'TOO_MANY_REQUESTS',
    body: { message: string; code: string },
    headers: Record<string, string>,
  ) => Error
}

/** A request into the window: `undefined` means within the limit, a number is in how many seconds the window opens anew. */
type Consume = (key: string, seconds: number, max: number) => number | undefined | Promise<number | undefined>

function inMemory(): Consume {
  const windows = new Map<string, { count: number; until: number }>()
  return (key, seconds, max) => {
    const now = Date.now()
    let window = windows.get(key)
    if (window === undefined || window.until <= now) {
      windows.delete(key)
      if (windows.size >= MAX_WINDOWS) windows.delete(windows.keys().next().value!)
      window = { count: 0, until: now + seconds * 1000 }
      windows.set(key, window)
    }
    window.count += 1
    return window.count <= max ? undefined : Math.ceil((window.until - now) / 1000)
  }
}

function inRedis({ client, prefix }: { client: () => QuotaRedis; prefix: string }): Consume {
  return async (key, seconds, max) => {
    const redis = client()
    const name = `${prefix}:code-quota:${key}`
    const count = await redis.incr(name)
    /* `NX`: the expiry is set when the window opens, and if the process died between the commands, by the next request. */
    await redis.expire(name, seconds, 'NX')
    if (count <= max) return undefined
    const left = await redis.ttl(name)
    return left > 0 ? left : seconds
  }
}

/* In one command: two pods with the same address queue up on the row, and no count is lost.
   The time is the database's, one for all pods. */
function inPostgres(db: QuotaDatabase): Consume {
  const isOver = sql`${codeQuotas.expiresAt} <= now()`
  const forget = async (): Promise<void> => {
    const over = db
      .select({ key: codeQuotas.key })
      .from(codeQuotas)
      .where(isOver)
      .limit(1000)
      .for('update', { skipLocked: true })
    await db.delete(codeQuotas).where(inArray(codeQuotas.key, over))
  }
  return async (key, seconds, max) => {
    const [window] = await db
      .insert(codeQuotas)
      .values({ key, count: 1, expiresAt: sql`now() + make_interval(secs => ${seconds})` })
      .onConflictDoUpdate({
        target: codeQuotas.key,
        set: {
          count: sql`case when ${isOver} then 1 else ${codeQuotas.count} + 1 end`,
          expiresAt: sql`case when ${isOver} then excluded.expires_at else ${codeQuotas.expiresAt} end`,
        },
      })
      .returning({
        count: codeQuotas.count,
        left: sql<number>`ceil(extract(epoch from ${codeQuotas.expiresAt} - now()))::int`,
      })
    if (window === undefined) throw new Error('база не вернула окно предела')
    /* Anyone at all can send addresses: closed windows are removed by whoever opens a new one. */
    if (window.count === 1) await forget()
    return window.count <= max ? undefined : Math.max(window.left, 1)
  }
}

/** The table is missing or the pods' role cannot see it: this is not a dropped connection, it will not fix itself. */
const isNotInstalled = (error: unknown): boolean =>
  ['42P01', '3F000', '42501'].some((state) => hasSqlState(error, state))

/**
 * Check for the Better Auth `before` hook; over the limit it throws 429 with `Retry-After`.
 * It does not belong in `sendVerificationOTP` itself: Better Auth swallows an exception thrown there,
 * and the refusal would become a silent 200. An address is counted whether such a user exists or not:
 * the refusal does not reveal it.
 */
export function createCodeQuota({ perHour = 10, perDay = 30, redis, db }: CodeQuotaOptions = {}): (
  context: CodeQuotaContext,
) => Promise<void> {
  let consume: Consume
  if (redis !== undefined) consume = inRedis(redis)
  else if (db !== undefined) consume = inPostgres(db)
  else consume = inMemory()

  return async (context) => {
    /* Requests for other kinds of codes would close sign-in for someone else's address without sending a single email. */
    const address = codeRequestAddress(context)
    if (address === undefined) return
    const key = createHash('sha256').update(address).digest('hex')
    let retryAfter: number | undefined
    try {
      /* Only what passed the hourly window goes into the daily one, i.e. the emails themselves:
         otherwise impatient clicks after a refusal would close sign-in for a day. */
      retryAfter = (await consume(`1h:${key}`, HOUR, perHour)) ?? (await consume(`1d:${key}`, DAY, perDay))
    } catch (error) {
      /* The limit is against abuse, and sign-in must not stop because of it. */
      const text = 'счётчик кодов недоступен, письмо уходит без предела'
      if (isNotInstalled(error)) logger.warn(`${text}: нужен шаг мигратора codeQuotaSchema`, error)
      else logger.info(text, error)
      return
    }
    if (retryAfter === undefined) return
    throw context.error(
      'TOO_MANY_REQUESTS',
      { message: say.refusals.CODE_QUOTA_EXCEEDED, code: 'CODE_QUOTA_EXCEEDED' },
      { 'Retry-After': String(retryAfter) },
    )
  }
}
