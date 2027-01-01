/* A statement that wants a table for itself queues behind whoever reads it, and whoever comes after queues behind that statement: one long
   reader and one migration stop everybody. So a transaction of a migration gives a lock up soon, which lets the others through, and is made
   again. The timeout is `local` to the transaction: behind a pooler in transaction mode a setting of the session does not stay.

   Type imports only: the steps import this file, and their subpaths ask for no driver of their own. */
import { setTimeout as sleep } from 'node:timers/promises'

import type postgres from 'postgres'

import { isLockTimeout } from '../postgres/sql-state.ts'

export interface Patience {
  /** How long a statement stands in line for a lock, ms: 1500 by default. Keep it above `deadlock_timeout`, only after that does autovacuum
   *  give way. */
  lockTimeoutMs?: number
  /** How long in all the refused transactions of one run are made again, ms: three minutes by default. */
  totalMs?: number
}

interface Run {
  lockTimeoutMs: number
  leftMs: number
  log: (line: string) => void
  /** A second connection: who holds a lock is seen only while it is waited for. */
  connect?: () => postgres.Sql
}

/** What the marking query tells of its transaction. */
export interface Marked {
  xid: string
  pid: number
}

/** Marks the transaction that `ask` queries as patient. */
export type Mark = (ask: (query: string) => PromiseLike<Iterable<Marked>>) => Promise<void>

const LOCK_TIMEOUT_MS = 1500
const TOTAL_MS = 180_000
/* The pause grows and not the wait for the lock: whoever comes after stands behind that wait. */
const FIRST_PAUSE_MS = 500
const LAST_PAUSE_MS = 5000

/* Keyed by the client: the steps and `after` of a run get that client and nothing else. */
const runs = new WeakMap<postgres.Sql, Run | false>()

const runOf = (
  { lockTimeoutMs = LOCK_TIMEOUT_MS, totalMs = TOTAL_MS }: Patience,
  { log, connect }: Pick<Run, 'log' | 'connect'>,
): Run => ({ lockTimeoutMs, leftMs: totalMs, log, connect })

/** The numbers and the one budget that all patient transactions of `client` share. */
export function setPatience(client: postgres.Sql, patience: Patience | false, own: Pick<Run, 'log' | 'connect'>): void {
  runs.set(client, patience !== false && runOf(patience, own))
}

interface Holder {
  table: string | null
  pid: number
  role: string | null
  application: string | null
  state: string | null
  seconds: number | null
}

/* Only the words of a refusal depend on it: nothing here may fail the migration. No text of a query, it may hold what people typed. */
function watcher({ connect, lockTimeoutMs }: Run) {
  let connection: postgres.Sql | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let seen: readonly Holder[] = []
  const stop = (): void => clearInterval(timer)
  const sample = async (own: postgres.Sql, pid: number): Promise<void> => {
    /* A wait for a row names no relation: the tuple lock the waiter holds meanwhile does. */
    const found = await own<Holder[]>`
      select coalesce(wanted.relation, (
          select relation from pg_locks where pid = wanted.pid and locktype = 'tuple' limit 1
        ))::regclass::text as table,
        blocker.pid, other.usename as role, other.application_name as application, other.state,
        round(extract(epoch from clock_timestamp() - other.xact_start))::int as seconds
      from pg_locks as wanted
        cross join lateral (select distinct unnest(pg_blocking_pids(wanted.pid)) as pid) as blocker
        left join pg_stat_activity as other on other.pid = blocker.pid
      where wanted.pid = ${pid} and not wanted.granted`
    if (found.length > 0) seen = found
  }
  return {
    follow(pid: number): void {
      stop()
      if (!connect) return
      timer = setInterval(
        () => {
          connection ??= connect()
          sample(connection, pid).catch(() => {})
        },
        Math.max(lockTimeoutMs / 3, 50),
      )
    },
    stop,
    holders: (): readonly Holder[] => seen,
    async close(): Promise<void> {
      stop()
      await connection?.end({ timeout: 1 })
    },
  }
}

function describe({ pid, role, application, state, seconds }: Holder): string {
  if (pid === 0) return 'подготовленная транзакция'
  const known = [
    role && `роль ${role}`,
    application && `приложение ${application}`,
    state,
    seconds !== null && `транзакция открыта ${seconds} с`,
  ]
  return `pid ${pid} (${known.filter(Boolean).join(', ')})`
}

/* A migration that ended the transaction itself has left a part of itself in the database: made again it would be applied twice. */
async function isRolledBack(client: postgres.Sql, xid: string): Promise<boolean> {
  const [transaction] = await client<Array<{ status: string }>>`select pg_xact_status(${xid}::xid8) as status`
  return transaction?.status === 'aborted'
}

/** Makes `attempt` again while it is refused a lock, within the patience of `client`'s run. `attempt` marks each transaction it opens. */
export async function retrying<T>(client: postgres.Sql, attempt: (mark: Mark) => Promise<T>): Promise<T> {
  const run = runs.get(client) ?? runOf({}, { log: (line) => process.stdout.write(`[migrate] ${line}\n`) })
  if (run === false) return attempt(async () => {})
  const watch = watcher(run)
  let since: number | undefined

  const again = async (tried: number): Promise<T> => {
    let xid: string | undefined
    try {
      return await attempt(async (ask) => {
        const [own] = await ask(
          `select set_config('lock_timeout', '${run.lockTimeoutMs}', true), pg_current_xact_id()::text as xid, pg_backend_pid() as pid`,
        )
        xid = own!.xid
        watch.follow(own!.pid)
      })
    } catch (error) {
      watch.stop()
      if (!isLockTimeout(error)) throw error
      if (xid !== undefined && !(await isRolledBack(client, xid)))
        throw new Error(
          'замок не дали после COMMIT внутри миграции: часть её уже в базе, повтор применил бы эту часть второй раз. Доведите миграцию вручную',
          { cause: error },
        )
      since ??= performance.now()
      const left = run.leftMs - (performance.now() - since)
      const holders = watch.holders()
      const table = holders[0]?.table
      if (left <= 0) {
        const who = holders.length > 0 ? ` Держат: ${holders.map(describe).join('; ')}.` : ''
        throw new Error(
          `${table ? `таблицу ${table}` : 'замок'} так и не освободили: попыток ${tried}, каждая ждала ${run.lockTimeoutMs} мс.${who} Отменённая транзакция откатилась целиком: освободите и выкатите снова`,
          { cause: error },
        )
      }
      const pause = Math.round(Math.min(FIRST_PAUSE_MS * 2 ** (tried - 1), LAST_PAUSE_MS, left))
      run.log(
        `${table ? `таблица ${table} занята` : 'замок занят'}: не дали за ${run.lockTimeoutMs} мс, ещё раз через ${pause} мс (попытка ${tried})`,
      )
      await sleep(pause)
      return again(tried + 1)
    }
  }

  try {
    return await again(1)
  } finally {
    if (since !== undefined) run.leftMs -= performance.now() - since
    await watch.close()
  }
}

/** Runs `work` in a transaction of `client` that does not stand in line for a lock, and makes it again from its start until it gets the lock
 *  or the patience of the run ends: nothing but work with the database belongs in it. */
export function patiently<T>(client: postgres.Sql, work: (sql: postgres.TransactionSql) => T | Promise<T>): Promise<T> {
  return retrying(
    client,
    (mark) =>
      client.begin(async (sql) => {
        await mark((query) => sql.unsafe<Marked[]>(query))
        return work(sql)
      }) as Promise<T>,
  )
}
