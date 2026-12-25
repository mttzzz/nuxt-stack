/* PULSE OF EXCHANGES WITH THIRD-PARTY SERVICES. The job passed, but the work is not done: the response is
   empty, the error sits in the body with code 200, there is no token and the code returned early. There was no
   exception, so the queue is green and Sentry is silent. The code itself names the outcome, here it is only
   counted: which of this is an alarm is decided by the alert rule. */

import { type AnyRelations, type SQL, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { rootCauseMessage } from '../postgres/root-cause.ts'
import { hasSqlState, someCause } from '../postgres/sql-state.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { clip } from '../sentry/runtime/utils/clip.ts'
/* From its own file, not from `/logger`: project unit tests replace that module with `createLogger` alone. */
import { createLogThrottle } from '../sentry/runtime/utils/log-throttle.ts'
import { cleanText } from '../sentry/runtime/utils/server-text.ts'
import { withDeadline } from '../server/deadline.ts'

const REASON_LENGTH = 200
const WAIT_MS = 1_000

const logger = createLogger('flows')

/**
 * A flow is one exchange with a third-party service. By `kind` the rule decides what counts as silence,
 * `everySeconds` is the exchange rhythm: docs/flows.md.
 */
export type Flow =
  | { title: string; kind: 'schedule'; everySeconds: number }
  | { title: string; kind: 'people' | 'rare'; everySeconds?: never }
export type FlowList = Readonly<Record<string, Flow>>

export type Done<T> = { kind: 'done'; items: number; value: T }
/** `reason` is the project's text or a caught exception. */
export type NotDone = { kind: 'refused' | 'skipped'; reason: unknown; value: undefined }
export type Outcome = Done<unknown> | NotDone

/** The exchange succeeded: `items` is the total received or sent, zero is an honest "nothing new". The caller of `run` gets `value`. */
export function done(items: number): Done<undefined>
export function done<T>(items: number, value: T): Done<T>
export function done(items: number, value?: unknown): Done<unknown> {
  return { kind: 'done', items, value }
}

/** The service refused, or its response is unusable. */
export const refused = (reason: string): NotDone => ({ kind: 'refused', reason, value: undefined })

/** The service was never reached: no token, switched off. This is not a success: a flow that is only ever skipped will raise an alarm. */
export const skipped = (reason: string): NotDone => ({ kind: 'skipped', reason, value: undefined })

/** The project's drizzle instance, not a transaction: a failed write would abort the transaction too. */
export type FlowsDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'execute'>

export interface Flows<List extends FlowList> {
  /** Runs the work and records the outcome it named. An exception is a failure, and the caller gets that same exception. */
  run: <O extends Outcome>(name: keyof List & string, work: () => Promise<O>) => Promise<O['value']>
  /** Records the outcome of work done elsewhere. Does not throw. */
  record: (name: keyof List & string, outcome: Outcome) => Promise<void>
}

/* An error text can contain anything: a response body, SQL with people's data, a key in a URL. What remains
   is the first line of the root cause up to the first `{` or tag, without secrets, and of a URL only the host:
   a key can also be in the path. The text is cut even before cleaning: on megabytes cleaning would stall the process. */
function reasonText(reason: unknown): string {
  const start = rootCauseMessage(reason).slice(0, 2_000)
  const text = cleanText(start.replaceAll(/^\s+|(?:[\n\r{]|<[a-z!?]|\[object ).*$/gisu, ''))
    .replaceAll(/(?<host>\w:\/\/[^\s/?#"]+)[^\s"]*/gu, '$<host>')
    /* Postgres does not store the null byte and would reject the whole write. */
    .replaceAll(/[\s\p{Cc}]+/gu, ' ')
  return clip(text, REASON_LENGTH).replace(/[ :[]+$/u, '') || (reason instanceof Error ? reason.name : 'без причины')
}

function changes(outcome: Outcome): SQL {
  if (outcome.kind === 'done') {
    if (outcome.items > 0) return sql`done = done + 1, items = items + ${outcome.items}, last_success_at = now()`
    if (outcome.items === 0) return sql`empty = empty + 1, last_success_at = now()`
    /* A response field was renamed and `undefined` arrived instead of a number: that is a breakage, not "empty". */
    return changes(refused(`done(${outcome.items})`))
  }
  const counter = sql.identifier(outcome.kind)
  return sql`${counter} = ${counter} + 1, last_failure_at = now(), last_reason = ${reasonText(outcome.reason)}`
}

/** Heartbeat in the project database; `flowsSchema` from `/flows/migrate` sets up the table and rows.
 * `flows` is the same list: names are checked against it. */
export function createFlows<List extends FlowList>({ db }: { db: FlowsDatabase; flows: List }): Flows<List> {
  /* Once a day per cause: while the cause lasts, there would be hundreds of log entries. */
  const throttle = createLogThrottle(24 * 60 * 60_000)

  /* Does not throw: the heartbeat is no reason to fail the work it reports on. */
  async function write(name: string, outcome: Outcome): Promise<void> {
    try {
      /* A rollout stopped the attempt. That says nothing about the service: the next attempt will. */
      if (outcome.kind !== 'done' && someCause(outcome.reason, (link) => link.name === 'AbortError')) return
      await db.execute(sql`update nuxt_stack_flows.flows set ${changes(outcome)} where name = ${name}`)
    } catch (error) {
      /* Only the root cause: the drizzle wrapper carries the query with `last_reason`, which must not leave the project database. */
      const cause = rootCauseMessage(error)
      if (throttle(cause) === undefined) return
      /* The table is missing or the pods' role cannot see it: this is not a dropped connection and will not fix itself. */
      if (hasSqlState(error, '42P01') || hasSqlState(error, '42501'))
        logger.warn('пульс не пишется: нужен шаг мигратора flowsSchema', { error: cause })
      else logger.info('пульс не записан', { error: cause })
    }
  }

  /* The deadline limits the wait, not the write: if the database recovers, the outcome will get there. */
  async function record(name: string, outcome: Outcome): Promise<void> {
    await withDeadline(write(name, outcome), WAIT_MS)
  }

  return {
    record,
    async run<O extends Outcome>(name: string, work: () => Promise<O>): Promise<O['value']> {
      let outcome: O
      try {
        outcome = await work()
      } catch (error) {
        await record(name, { kind: 'refused', reason: error, value: undefined })
        throw error
      }
      await record(name, outcome)
      return outcome.value
    },
  }
}
