/* QUESTIONS TO THE DATA: each is a query for rows that must not be in the database. It asks read-only and
   with a deadline, and a question that could not be asked is an answer too: you cannot say «чисто» based
   on it. */

import { type AnyRelations, type SQLWrapper, sql, TransactionRollbackError } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { rootCauseMessage } from '../postgres/root-cause.ts'
import { someCause } from '../postgres/sql-state.ts'

export interface Check {
  /** What is wrong, in words for a person: «заказ отправлен без единой позиции». */
  says: string
  /** Rows that must not exist. Only the `id` column, the row key, is used: it goes into the log and into Sentry. */
  find: SQLWrapper
  /** Known exceptions: `id` and the reason. */
  except?: Readonly<Record<string, string>>
}

/** Check name → check. The previous answer is remembered under this name. */
export type Checks = Readonly<Record<string, Check>>

/** The project's drizzle instance. */
export type ChecksDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'transaction'>
export type Transaction = Parameters<Parameters<ChecksDatabase['transaction']>[0]>[0]

export interface ChecksOptions {
  db: ChecksDatabase
  checks: Checks
  /** Deadline for one check, 10 seconds by default. Keep it below the database client's query timeout. */
  deadlineMs?: number
}

export interface Answer {
  name: string
  says: string
  /** Rows that must not exist, exceptions excluded. */
  ids: string[]
  /** Exceptions for which such rows no longer exist. */
  unneeded: string[]
  /** Why there is no answer: `ids` and `unneeded` are then empty and mean nothing. */
  failure?: string | undefined
}

/* Anything more is no longer a list of violations but a matter of the pod's memory: the check is wrong or
   everything broke together. */
const MAX_ROWS = 10_000
/* An email address, a phone number with a plus and a first and last name do not pass: what was selected is not a key. */
const KEY = /^[\p{L}\p{N}_.:/#-]{1,200}$/u

/* The text of a refusal may quote a row (a function of the project raises it so), and that does not belong in an event. Free of rows are errors
   about the query itself: syntax and names, a write in read-only mode, deadline and resources. Of class 22 `rootCauseMessage` cuts the value. */
const FREE_OF_DATA = /^(?:0A|22|25|42|53|54|57)/u
const SQL_STATE = /^[0-9A-Z]{5}$/u

/* postgres.js has it in `code`, Bun.SQL in `errno`. */
function sqlStateOf(error: unknown): string | undefined {
  let state: string | undefined
  someCause(error, (link) => {
    state = ['errno', 'code'].map((key) => String(Reflect.get(link, key))).find((value) => SQL_STATE.test(value))
    return state !== undefined
  })
  return state
}

function reasonOf(error: unknown): string {
  const state = sqlStateOf(error)
  return state === undefined || FREE_OF_DATA.test(state) ? rootCauseMessage(error) : `отказ базы ${state}`
}

/* A savepoint for every check: after an error a Postgres transaction executes nothing more. It is always rolled back, and the write ban ends
   with it: postgres.js leaves a successful one open until the end of the transaction. */
async function idsOf(tx: Transaction, find: SQLWrapper): Promise<string[]> {
  let rows: Array<{ id: string | null }> = []
  try {
    await tx.transaction(async (asking) => {
      await asking.execute(sql`set local transaction_read_only = on`)
      rows = await asking
        .selectDistinct({ id: sql<string | null>`found.id::text` })
        /* On a new line: the query may end with a comment. */
        .from(sql`(${find.getSQL()}\n) as found`)
        .orderBy(sql`1`)
        .limit(MAX_ROWS + 1)
      asking.rollback()
    })
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error
  }
  if (rows.length > MAX_ROWS) throw new Error(`строк больше ${MAX_ROWS}`)
  return rows.map(({ id }) => {
    if (id === null || !KEY.test(id)) throw new Error('в колонке `id` не ключ строки')
    return id
  })
}

async function ask(tx: Transaction, name: string, { says, find, except = {} }: Check): Promise<Answer> {
  try {
    const found = new Set(await idsOf(tx, find))
    const excepted = new Set(Object.keys(except))
    return { name, says, ids: [...found.difference(excepted)], unneeded: [...excepted.difference(found)] }
  } catch (error) {
    return { name, says, ids: [], unneeded: [], failure: reasonOf(error) }
  }
}

export async function askAll(tx: Transaction, { checks, deadlineMs = 10_000 }: ChecksOptions): Promise<Answer[]> {
  await tx.execute(sql`select set_config('statement_timeout', ${String(deadlineMs)}, true)`)
  /* `fromAsync` asks the next check once the previous one is answered. */
  return Array.fromAsync(Object.entries(checks), ([name, check]) => ask(tx, name, check))
}

/** Asks the checks and returns the answers: writes nothing to the database or the log. For tests and for a copy of the data. */
export const askChecks = (options: ChecksOptions): Promise<Answer[]> =>
  options.db.transaction((tx) => askAll(tx, options))
