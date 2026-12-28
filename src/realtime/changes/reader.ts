import { subscribe, unsubscribe } from 'node:diagnostics_channel'

import { type AnyRelations, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { rootCauseMessage } from '../../postgres/root-cause.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { createLogThrottle } from '../../sentry/runtime/utils/log-throttle.ts'
import { EXPIRED, withDeadline } from '../../server/deadline.ts'
import { count, observe } from '../stats.ts'
import type { LabelsOf } from '../sums.ts'
import { type ChangesMessage, idsByTable, type LogRow, mergeChanges } from './merge.ts'
import { LOG, READER, SCHEMA_NAME } from './schema.ts'
import { type Tables, watchedOf } from './tables.ts'
import { TRIGGERS } from './triggers.ts'

/* THE READER OF THE LOG. Every pod looks for something new, one at a time tells it: under an advisory lock of a transaction, which a
   dead pod lets go with its connection. The pass is told first and marked after, so a pod that dies in between repeats it.

   Ids cannot be the cursor, a transaction takes one early and commits late, and neither can the oldest running transaction: it is one for
   all databases of the server, and a long one in a neighbour would hold everybody. The cursor is the snapshot of the previous pass:
   whatever was not finished then is told as soon as it is. */

const POLL_MS = 250
/* The changes of a stream of writes gather this long; the first one after a silence does not wait. */
const PACE_MS = 100
/* Another pod is telling, and what woke this one may have come too late for it. */
const BUSY_MS = 50
/* A pod in a stream of its own writes asks no more often than this. */
const WAKE_GAP_MS = 20
const FAILED_MS = 500
const FAILED_MAX_MS = 5_000
const PUBLISH_MS = 5_000
/* More values of one table than this in one pass: any row of it. */
const PASS_MAX = 2_000

/* Told rows are kept from one turn to the next, for the cursors in the memory of the pods. A cursor older than a turn is not followed up:
   everybody is asked to read again. */
const TURN = '10 minutes'
const TURN_MS = 600_000
/* A cursor that stands still makes every poll look at the rows told since. */
const SAVE = '1 minute'

/* Of this package alone, in every database its own. */
const LOCK_KEY = 7_020_261_228

const LOG_WINDOW_MS = 10 * 60_000

const log = sql.raw(LOG)
const reader = sql.raw(READER)
/* What `cursor` does not see: a transaction that began after it, or was open in it, never both. Two ranges of the index and not
   `pg_visible_in_snapshot` from `xmin` on: a transaction that stays open anywhere on the server holds `xmin`, and every look would go through
   all that was written since. */
const unseenBy = (cursor: ReturnType<typeof sql>) => sql`(
  select tx, tab, rows, at from ${log} where tx >= pg_snapshot_xmax(${cursor})
  union all
  select tx, tab, rows, at from ${log} where tx = any(array(select pg_snapshot_xip(${cursor})))
) as unseen`

/* One text of JSON instead of rows: a statement repeated a hundred times is one line, and the driver has nothing to interpret.

   Postgres guesses that a fifth of the log is unseen and that the table of one row has hundreds. `order by tx` leads it to the index in place
   of reading the whole log, `limit 1` and `jit` keep it from compiling a plan of a millisecond for two hundred. */
const linesUnseenBy = (cursor: ReturnType<typeof sql>) => sql`(
  select json_agg(json_build_array(tab, rows, greatest(0, extract(epoch from statement_timestamp() - since) * 1000)::int, lines))::text from (
    select distinct tab, since, lines, case when total <= ${sql.raw(String(PASS_MAX))} then rows end as rows from (
      select tab, rows, min(at) over own as since, count(*) over own as lines,
        sum(coalesce(jsonb_array_length(rows), 1)) over own as total
      from (select tab, rows, at from ${unseenBy(cursor)} order by tx) as ordered
      window own as (partition by tab)
    ) as found
  ) as line
)`

/* The numbers of transactions have gone back, and the snapshot means nothing. Of the cursor in the table only in a copy of the database on
   another server: a failover that loses the last writes takes the cursor back with them. */
const isAhead = (cursor: ReturnType<typeof sql>) =>
  sql`coalesce(pg_snapshot_xmax(${cursor}) > pg_snapshot_xmax(pg_current_snapshot()), false)`
const isForeign = isAhead(sql`cursor`)

export type ChangesDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'execute' | 'transaction'>

export interface ChangesOptions<List extends Tables> {
  tables: List
  /** The project's drizzle instance. */
  db: ChangesDatabase
  /** Resolves when the gate has the messages, or has refused them for good; after a rejection they come again. `ages`: by table, how many
   *  ms ago the oldest of its changes was made. */
  publish: (messages: readonly ChangesMessage[], ages: ReadonlyMap<string, number>) => Promise<void>
}

export type OnRows = (ids: readonly string[] | undefined) => void

export interface Changes<Name extends string = string> {
  start: () => void
  /** Resolves when the pass under way is over. */
  stop: () => Promise<void>
  /** Names of the watched tables that have no triggers: nobody will hear of them. */
  missing: () => Promise<string[]>
  /** Looks at once instead of at the next poll. Called by the reader itself after every write of this process. */
  wake: () => void
  /** Rows of the table have changed, on this very pod, whoever changed them: for what it keeps in its memory. Without ids: any row. */
  onRows: (table: Name, run: OnRows) => void
  /** The handlers of `onRows` on this pod have run for everything committed before the call. Rejects when the database does not answer. */
  caughtUp: () => Promise<void>
  /** Says in the metrics how the log and its reader are. */
  measure: () => Promise<void>
}

interface State {
  bytes: number
  age: number | null
  behind: number | null
  /** The number of the transaction that keeps old rows of the whole server from being cleaned. While it is open, the snapshots of all the
   *  others begin with it, so its own backend comes first. */
  holding: string | null
  holder: Exclude<LabelsOf<'log_horizon_seconds'>[0], 'nobody'> | null
}

interface Look {
  isNew: boolean
  isDue: boolean
  isTurn: boolean
  /** Milliseconds since the last pass that told something. */
  age: number
  /** The same of the pod's own cursor. */
  isAhead: boolean
  /** When the server was started: another one after a failover. */
  server: string
  snapshot: string
  lines: string | null
}

interface Pass {
  isForeign: boolean
  isLate: boolean
  snapshot: string
  lines: string | null
}

const parse = (lines: string | null): LogRow[] => {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- made by `linesUnseenBy` */
  return lines === null ? [] : (JSON.parse(lines) as LogRow[])
}

/* postgres.js answers with the rows themselves. */
async function rowOf<Row>(answer: PromiseLike<unknown>): Promise<Row | undefined> {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the shape is that of the query beside the call */
  return ((await answer) as Row[])[0]
}

const WRITES = new Set(['INSERT', 'UPDATE', 'DELETE', 'MERGE'])
const QUERIES = 'tracing:postgres:query:asyncEnd'

/* EVERY WRITE OF THIS PROCESS, as postgres.js itself tells of it: https://github.com/porsager/postgres#diagnostics-channels. Nobody sees a
   write of a transaction before its end, so that one waits for the `commit` of the same connection. The mark after a pass is a write as well:
   the look after it finds what has come meanwhile. */
function onWrite(wake: () => void): () => void {
  /* Connections in a transaction, and whether it has written. */
  const open = new Map<unknown, boolean>()
  const listen = (message: unknown): void => {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fields the driver documents */
    const { command, connection, query } = message as { command?: string; connection?: unknown; query?: string }
    if (command === 'BEGIN') open.set(connection, false)
    else if (command === 'COMMIT') {
      if (open.get(connection) === true) wake()
      open.delete(connection)
    } else if (command === 'ROLLBACK' && query?.startsWith('rollback to') !== true) open.delete(connection)
    else if (command !== undefined && WRITES.has(command)) {
      if (open.has(connection)) open.set(connection, true)
      else wake()
    }
  }
  subscribe(QUERIES, listen)
  return () => {
    unsubscribe(QUERIES, listen)
  }
}

export function createChanges<List extends Tables>({
  tables,
  db,
  publish,
}: ChangesOptions<List>): Changes<keyof List & string> {
  const logger = createLogger('realtime')
  const throttle = createLogThrottle(LOG_WINDOW_MS)
  const say = (what: string, error: unknown): void => {
    const cause = rootCauseMessage(error)
    if (throttle(`${what}${cause}`) !== undefined) logger.warn(what, { error: cause })
  }

  const listeners = new Map<string, OnRows[]>()
  /* The cursor of `onRows`: what this very pod has seen. */
  let seen: { snapshot: string; server: string; at: number } | undefined

  /* After a failover the cursor in the memory may be ahead of the database, and not for long: once the new server has given as many numbers
     as were lost, only its start tells that they are other transactions. */
  function tellPod({ snapshot, server, isAhead: isBeyond, lines }: Look): void {
    const isLost = seen?.server !== server || isBeyond || performance.now() - seen.at > TURN_MS
    const changed = isLost ? undefined : idsByTable(tables, parse(lines))
    seen = { snapshot, server, at: performance.now() }
    for (const [name, handlers] of listeners) {
      if (changed?.has(name) === false) continue
      for (const handler of handlers) {
        try {
          handler(changed?.get(name))
        } catch (error) {
          say(`onRows of ${name} threw`, error)
        }
      }
    }
  }

  /* The one query of an idle pod. */
  async function look(): Promise<Look> {
    const own = sql`${listeners.size > 0 ? (seen?.snapshot ?? null) : null}::text::pg_snapshot`
    const found = await rowOf<Look>(
      db.execute(sql`
        select (select true from ${unseenBy(sql`cursor`)} order by tx limit 1) is not null as "isNew",
          saved_at < now() - ${SAVE}::interval or ${isForeign} as "isDue",
          turned_at < now() - ${TURN}::interval as "isTurn",
          (extract(epoch from now() - saved_at) * 1000)::float8 as age,
          ${isAhead(own)} as "isAhead", pg_postmaster_start_time()::text as server,
          pg_current_snapshot()::text as snapshot,
          ${linesUnseenBy(own)} as lines
        from ${reader} limit 1`),
    )
    if (found === undefined) throw new Error(`${READER} is empty`)
    if (listeners.size > 0) tellPod(found)
    return found
  }

  /* One look after another, or an older one would take the cursor of `onRows` back. Whoever asks while one is under way shares the next. */
  let last: Promise<Look | void> = Promise.resolve()
  let coming: Promise<Look> | undefined
  const lookAnew = (): Promise<Look> =>
    (coming ??= last
      .catch(() => {})
      .then(() => {
        coming = undefined
        const own = look()
        last = own
        return own
      }))

  /* What was told by the turn before is deleted. While the gate is silent the cursor stands still and the log would grow without an end: what
     has come by now then goes at the next turn, told or not, everybody will be asked to read again. One pod does it, the rest pass by. */
  const turn = () =>
    db.execute(sql`
      with old as materialized (
        select past, case when saved_at < now() - ${TURN}::interval then pg_current_snapshot() else cursor end as next
        from ${reader} where turned_at < now() - ${TURN}::interval for update skip locked
      ), gone as (
        delete from ${log} using old where tx < pg_snapshot_xmax(old.past) and pg_visible_in_snapshot(tx, old.past)
      )
      update ${reader} set turned_at = now(), past = old.next from old`)

  /** `false`: another pod is at it. */
  const pass = (): Promise<boolean> =>
    db.transaction(async (tx) => {
      /* The cursor is read by a statement of its own after the lock: the one that takes the lock may still see the cursor of before the
         last pass. A pod that froze in the middle does not hold the others for ever. */
      const [locked, found] = await Promise.all([
        rowOf<{ isMine: boolean }>(
          tx.execute(sql`
            select pg_try_advisory_xact_lock(${sql.raw(String(LOCK_KEY))}) as "isMine",
              set_config('jit', 'off', true), set_config('idle_in_transaction_session_timeout', ${String(2 * PUBLISH_MS)}, true)`),
        ),
        rowOf<Pass>(
          tx.execute(sql`
            select ${isForeign} as "isForeign", saved_at < now() - ${TURN}::interval as "isLate",
              pg_current_snapshot()::text as snapshot, ${linesUnseenBy(sql`cursor`)} as lines
            from ${reader} limit 1`),
        ),
      ])
      if (locked?.isMine !== true || found === undefined) return false

      const readAt = performance.now()
      const isLost = found.isForeign || found.isLate
      const lines = isLost ? [] : parse(found.lines)
      const messages: readonly ChangesMessage[] = isLost
        ? [{ to: ['all'], frame: { t: '@resync' } }]
        : mergeChanges(tables, lines, (name, error) => {
            say(`the circles of ${name} are not known, everybody is told`, error)
          })
      const told = new Map(lines.map(([tab, , age = 0, total = 1]) => [tab, { age, total }]))
      if (messages.length > 0) {
        const ages = new Map(Array.from(told, ([tab, { age }]) => [tab, age]))
        if ((await withDeadline(publish(messages, ages), PUBLISH_MS)) === EXPIRED) {
          throw new Error('the gate has not answered in time')
        }
      }
      for (const [tab, { age, total }] of told) {
        count('changes', total, tab)
        observe('fresh', (age + performance.now() - readAt) / 1000, 'told')
      }
      if (isLost) count('resyncs', 1, found.isForeign ? 'foreign' : 'late')
      const snapshot = sql`${found.snapshot}::text::pg_snapshot`
      if (found.isForeign) await tx.execute(sql`delete from ${log}`)
      await tx.execute(sql`
        update ${reader} set cursor = ${snapshot}, saved_at = clock_timestamp()
          ${found.isForeign ? sql`, past = ${snapshot}` : sql``}`)
      return true
    })

  let isStopped = false
  let isWoken = false
  let rouse: (() => void) | undefined
  const wake = (): void => {
    isWoken = true
    rouse?.()
  }

  /** One look and what it asks for; answers how long to wait before the next one, and whether a write may cut that short. */
  async function round(): Promise<{ ms: number; isFirm?: boolean }> {
    const found = await lookAnew()
    if (found.isTurn) await turn()
    if (!found.isNew && !found.isDue) return { ms: POLL_MS }
    if (found.age < PACE_MS) return { ms: PACE_MS - found.age, isFirm: true }
    return (await pass()) ? { ms: POLL_MS } : { ms: BUSY_MS, isFirm: true }
  }

  async function rest(ms: number, isFirm: boolean): Promise<void> {
    if (isStopped || (isWoken && !isFirm)) return
    const { promise, resolve } = Promise.withResolvers<void>()
    const timer = setTimeout(resolve, ms)
    rouse = () => {
      if (isStopped || !isFirm) resolve()
    }
    await promise
    clearTimeout(timer)
  }

  /* One look after another: a slow one is not overtaken. */
  async function run(): Promise<void> {
    let failures = 0
    // oxlint-disable-next-line no-unmodified-loop-condition -- `stop` does it
    while (!isStopped) {
      const startedAt = performance.now()
      let next: { ms: number; isFirm?: boolean }
      isWoken = false
      try {
        // oxlint-disable-next-line no-await-in-loop -- one after another on purpose
        next = await round()
        failures = 0
      } catch (error) {
        say('changes of tables are not told, trying again', error)
        next = { ms: Math.min(FAILED_MS * 2 ** failures, FAILED_MAX_MS), isFirm: true }
        failures += 1
      }
      // oxlint-disable-next-line no-await-in-loop -- the pause between two looks
      await rest(next.ms, next.isFirm === true)
      const gap = WAKE_GAP_MS - (performance.now() - startedAt)
      // oxlint-disable-next-line no-await-in-loop -- the pause between two looks
      if (gap > 0) await rest(gap, true)
    }
  }

  /* By this pod's own watch: the server says when a transaction began only to those with the right to see it. */
  let held: { by: string; since: number } | undefined

  async function measure(): Promise<void> {
    const state = await rowOf<State>(
      db.execute(sql`
        select pg_total_relation_size(to_regclass(${LOG}))::float8 as bytes,
          extract(epoch from clock_timestamp() - (select at from ${log} order by tx limit 1))::float8 as age,
          extract(epoch from clock_timestamp() - (select at from ${unseenBy(sql`cursor`)} order by tx limit 1))::float8 as behind,
          oldest.*
        from ${reader} left join lateral (
          select held::text as holding,
            case when datname is null then 'replica' when datname = current_database() then 'own' else 'neighbour' end as holder
          from (
            select *, case when age(backend_xid) >= age(backend_xmin) then backend_xid else coalesce(backend_xmin, backend_xid) end as held
            from pg_stat_activity where pid <> pg_backend_pid()
          ) as activity
          where held is not null
          order by age(held) desc, (backend_xid is not distinct from held) desc, xact_start limit 1
        ) as oldest on true
        limit 1`),
    )
    if (!state) return
    observe('log_bytes', state.bytes)
    observe('log_age_seconds', Math.max(0, state.age ?? 0))
    observe('log_behind', Math.max(0, state.behind ?? 0))
    const now = performance.now()
    if (state.holding === null) held = undefined
    else if (held?.by !== state.holding) held = { by: state.holding, since: now }
    observe('log_horizon_seconds', held ? (now - held.since) / 1000 : 0, state.holder ?? 'nobody')
  }

  let running: Promise<void> | undefined
  let deafen: (() => void) | undefined
  return {
    start() {
      if (running !== undefined) return
      deafen = onWrite(wake)
      running = run()
    },
    async stop() {
      isStopped = true
      deafen?.()
      rouse?.()
      await running
    },
    async missing() {
      const answer = await rowOf<{ names: string[] | null }>(
        db.execute(sql`
          select array_agg(name) as names from (
            select proname::text as name from pg_trigger join pg_proc on pg_proc.oid = tgfoid
            where pronamespace = to_regnamespace(${SCHEMA_NAME}) and tgenabled = 'O'
            group by proname having count(*) = ${TRIGGERS.length}
          ) as whole`),
      )
      const known = new Set(answer?.names)
      return watchedOf(tables).flatMap(([name]) => (known.has(name) ? [] : [name]))
    },
    wake,
    onRows(table, handler) {
      listeners.set(table, [...(listeners.get(table) ?? []), handler])
    },
    async caughtUp() {
      if (listeners.size > 0) await lookAnew()
    },
    measure,
  }
}
