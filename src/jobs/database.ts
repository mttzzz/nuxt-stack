import type { SQL } from 'bun'
import { fromBunSql } from 'pg-boss'

import { isTransientPgError } from '../postgres/transient.ts'
import { logger } from './logging.ts'

/* BUS QUERY DEADLINE. The network to the pooler can also die silently, without FIN or RST: a node is lost, a virtual machine
   is moved. The kernel waits about 16 minutes for a reply on such a connection, and the bus has three connections, so
   polling, schedules and job results all stall together — without a single error and with the readiness probe green. */

/** The application client waits just as long. pg-boss itself considers a query slow if it takes over 30 seconds. */
export const DEADLINE_MS = 60_000

/* Maintenance — `BEGIN … COMMIT` scripts (queue counting, cleanup) and index rebuilds — takes longer the larger
   the table is, and a rebuild also waits for other transactions: with the common deadline it might never finish. Its
   deadline is ten times longer, but a dead connection will release it much sooner too: the deadline of a neighbouring
   poll will close the pool. */
const MAINTENANCE = /^\s*(?:BEGIN\b|(?:REINDEX|DROP) INDEX CONCURRENTLY\b)/iu
const MAINTENANCE_FACTOR = 10

/* Writing job results. If the result of a completed job is not written, pg-boss will declare the job failed and it will
   run a second time, while pg-boss itself retries the write for little more than a second and does not recognize a refused
   connection from Bun: a pooler restart takes longer. A repeat is safe: the write is guarded by the attempt number.
   Other queries need the failure immediately: a poll will come again, and a person is waiting for the sender. */
const RESULTS = /\bretry_count int, output jsonb\b/u
const RESULTS_RETRY_MS = 500

type PgBossDatabase = ReturnType<typeof fromBunSql>

export interface BusDatabase extends PgBossDatabase {
  /** Closes the connections, and there will be no new ones. Waits for in-flight queries no longer than
   *  `timeoutSeconds`; a second call with zero also cuts short the first call's wait. */
  close: (timeoutSeconds: number) => Promise<void>
}

/** The bus database for pg-boss on top of a replaceable pool; the first query opens the pool.
 *
 *  A query that has not replied by the deadline tears down the whole pool: a slow connection cannot be told from
 *  a dead one, and the neighbouring ones are on the same network. Everyone waiting on the old pool also fails, with a
 *  dropped-connection error code: pg-boss will repeat the poll itself, and the next query will open a new pool.
 *  A result write is retried right here, for one more deadline of the same length. */
export function openBusDatabase(open: () => SQL, deadlineMs = DEADLINE_MS): BusDatabase {
  let current: { sql: SQL; db: PgBossDatabase } | undefined
  let closed = false

  function connect(): { sql: SQL; db: PgBossDatabase } {
    const sql = open()
    return { sql, db: fromBunSql(sql) }
  }

  const runOnce: PgBossDatabase['executeSql'] = async (text, values) => {
    if (closed) {
      throw Object.assign(new Error('соединения шины закрыты'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
    }
    const pool = (current ??= connect())
    const limitMs = MAINTENANCE.test(text) ? deadlineMs * MAINTENANCE_FACTOR : deadlineMs
    const timer = setTimeout(() => {
      /* The deadline expires for several queries at once, but the pool is replaced only once. */
      if (current !== pool) return
      current = undefined
      logger.info('база не ответила в срок, соединения шины открываются заново', { limitMs })
      void pool.sql.close({ timeout: 0 }).catch(() => undefined)
    }, limitMs)
    try {
      return await pool.db.executeSql(text, values)
    } finally {
      clearTimeout(timer)
    }
  }

  async function runUntil(
    retryUntil: number,
    ...query: Parameters<PgBossDatabase['executeSql']>
  ): ReturnType<PgBossDatabase['executeSql']> {
    try {
      return await runOnce(...query)
    } catch (error) {
      if (closed || performance.now() >= retryUntil || !isTransientPgError(error)) throw error
      await Bun.sleep(RESULTS_RETRY_MS)
      return runUntil(retryUntil, ...query)
    }
  }

  return {
    executeSql: (text, values) =>
      RESULTS.test(text) ? runUntil(performance.now() + deadlineMs, text, values) : runOnce(text, values),
    async close(timeoutSeconds) {
      closed = true
      await current?.sql.close({ timeout: timeoutSeconds })
    },
  }
}
