import { createHash, randomUUID } from 'node:crypto'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

import { type AnyRelations, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { isFields } from '../../errors/fields.ts'
import { rootCauseMessage } from '../../postgres/root-cause.ts'
import { createTransientGate, isTransientPgError } from '../../postgres/transient.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { createLogThrottle } from '../../sentry/runtime/utils/log-throttle.ts'
import { EXPIRED, withDeadline } from '../../server/deadline.ts'
import { DAYS } from '../days.ts'
import { outside } from '../outside.ts'
import { CALL_MS, PASS_HELD_MS, PASS_MS } from '../patience.ts'
import { type Frame, isOpenItems } from '../protocol.ts'
import { count, observe } from '../stats.ts'
import type { LabelsOf } from '../sums.ts'
import { spareIdOf } from './bulk.ts'
import { type ChangesMessage, type Fate, idsByTable, type LogRow, mergeChanges, type Reason } from './merge.ts'
import { ASLEEP, LOG, READER, SCHEMA_NAME, SERVER, VALUES_MAX } from './schema.ts'
import { type Tables, watchedOf } from './tables.ts'
import { TRIGGERS } from './triggers.ts'

/* THE READER OF THE LOG. Every pod looks for something new, one at a time tells it: under an advisory lock of a transaction, which a
   dead pod lets go with its connection. The pass is told first and marked after, so a pod that dies in between repeats it.

   Ids cannot be the cursor, a transaction takes one early and commits late, and neither can the oldest running transaction: it is one for
   all databases of the server, and a long one in a neighbour would hold everybody. The cursor is the snapshot of the previous pass:
   whatever was not finished then is told as soon as it is. */

const POLL_MS = 250
/* A failover does not pass between two answers this close: longer than that and the pod asks anew which server it is. A pooler does not
   refuse meanwhile, it holds the question and gives it to the new server. */
const GLANCE_MS = 1_000
/* The changes of a stream of writes gather this long; the first one after a silence does not wait. */
const PACE_MS = 100
/* Another pod is telling, and what woke this one may have come too late for it. */
const BUSY_MS = 50
/* A pod in a stream of its own writes asks no more often than this. */
const WAKE_GAP_MS = 20
const FAILED_MS = 500
const FAILED_MAX_MS = 5_000

/* THE PRICE OF WHAT IS TOLD, in circles. The gate gives a portal a thousand a second and five seconds of them at once; the rest of that is for
   `tell` and for those who hear. A bulk passes at once, one bulk after another waits, and what comes meanwhile joins it: refused by the gate,
   they would hold the ordinary changes for longer. */
const CIRCLES_PER_S = 800
const AHEAD_MS = 3_000
/* A message to everybody, or to whoever has a record open, costs by those who hear it, and that is not known here. */
const CROWD = 200

/* A mark names so many transactions, more are named by the last of them. */
const PLACES_MAX = 8

/* Told rows are kept from one turn to the next, for the cursors in the memory of the pods. A cursor older than a turn is not followed up:
   everybody is asked to read again. */
const TURN = '10 minutes'
const TURN_MS = 600_000
/* What is deleted at one look: a statement that a time limit of the database cuts would never come to an end. */
const PORTION = sql.raw('20000')
/* A cursor that stands still makes every poll look at the rows told since. */
const SAVE = '1 minute'

/* Of this package alone, in every database its own. */
const LOCK_KEY = 7_020_261_228

const LOG_WINDOW_MS = 10 * 60_000

const log = sql.raw(LOG)
const reader = sql.raw(READER)
const server = sql.raw(SERVER)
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
const MOST = sql.raw(String(VALUES_MAX))
/* A table with too many values in one pass is what a bulk is: without the ids and the days they may be few. `spares`: which column that is, by table. */
const linesUnseenBy = (cursor: ReturnType<typeof sql>, spares: string) => sql`(
  with found as (
    select tab, rows, sum(coalesce(jsonb_array_length(rows), 1)) over own as total, count(*) over own as lines,
      min(at) over own as since,
      bool_or(rows is null or rows = '[]') over own as is_any
    from (select tab, rows, at from ${unseenBy(cursor)} order by tx) as ordered
    window own as (partition by tab)
  ), lines as (
    select distinct tab, rows, lines, since from found where total <= ${MOST} or (is_any and (rows is null or rows = '[]'))
    union all
    select tab, case when count(*) <= ${MOST} then jsonb_agg(value) else '[]' end, lines, since from (
      select distinct tab, lines, since, each.value - coalesce(${spares}::text::jsonb ->> tab, '') - ${sql.raw(`'${DAYS}'`)} as value
      from found cross join lateral jsonb_array_elements(rows) as each (value)
      where not is_any and total > ${MOST}
    ) as few group by tab, lines, since
  )
  select json_agg(json_build_array(
    tab, rows, lines, greatest(0, extract(epoch from statement_timestamp() - since) * 1000)::int
  ))::text from lines
)`

/* `../place.ts` says what for. */
/** Where the database stands for this very statement. */
export const HERE = sql`${server} || ':' || pg_current_snapshot()::text`
/* The transactions of the pass, by table. */
const placesOf = (cursor: ReturnType<typeof sql>) => sql`(
  select json_object_agg(tab, place)::text from (
    select tab, ${server} || ':' || case when count(*) <= ${sql.raw(String(PLACES_MAX))} then string_agg(tx::text, ',')
      else '<' || (array_agg(tx::text order by tx desc))[1] end as place
    from (select distinct tab, tx from (select tab, tx from ${unseenBy(cursor)} order by tx) as ordered) as each group by tab
  ) as told
)`

const priceOf = (messages: readonly ChangesMessage[]): number =>
  messages
    .flatMap(({ to }) => to)
    .reduce((sum, circle) => sum + (circle === 'all' || isOpenItems(circle) ? CROWD : 1), 0)

/* The numbers of transactions have gone back, and the snapshot means nothing. Of the cursor in the table only in a copy of the database on
   another server: a failover that loses the last writes takes the cursor back with them. */
const isAhead = (cursor: ReturnType<typeof sql>) =>
  sql`coalesce(pg_snapshot_xmax(${cursor}) > pg_snapshot_xmax(pg_current_snapshot()), false)`
const isForeign = isAhead(sql`cursor`)
const isOld = sql`saved_at < now() - ${SAVE}::interval`
/* How the log and the gate stand, of `Look`. */
const TIMES = sql`turned_at < now() - ${TURN}::interval as "isTurn",
  turned_at < now() - ${ASLEEP}::interval as "isAsleep",
  (extract(epoch from now() - saved_at) * 1000)::float8 as age,
  (extract(epoch from free_at - now()) * 1000 - ${sql.raw(String(AHEAD_MS))})::float8 as owed,
  pg_current_snapshot()::text as snapshot`
const endOf = (snapshot: string): bigint => BigInt(snapshot.split(':')[1]!)

export type ChangesDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'execute' | 'transaction'>

export interface ChangesOptions<List extends Tables> {
  tables: List
  /** The project's drizzle instance. */
  db: ChangesDatabase
  /** What became of each message, in their order, after so many ms at most. Undefined where there is no gate: such a pod tells nobody, so it
   *  leaves the changes to those that do. `ages`: by table, how many ms ago the oldest of its changes was made. */
  publish?:
    | ((
        messages: readonly ChangesMessage[],
        ms?: number,
        ages?: ReadonlyMap<string, number>,
      ) => Promise<readonly Fate[]>)
    | undefined
}

type Publish = NonNullable<ChangesOptions<Tables>['publish']>

export type OnRows = (ids: readonly string[] | undefined) => void
/** What has changed, as it is told to the tabs; `undefined`: something has been missed, anything may have changed. */
export type OnTold = (messages: readonly ChangesMessage[] | undefined) => void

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
  /** The same of all tables at once, by their circles. */
  onTold: (run: OnTold) => void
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
  /** The triggers write nothing: nobody has read for too long. */
  isAsleep: boolean
  /** Milliseconds since the last pass that told something. */
  age: number
  /** Milliseconds until the gate has carried enough of what it was told. */
  owed: number
  /** The same of the pod's own cursor. */
  isAhead: boolean
  server: string
  snapshot: string
  lines: string | null
}

interface Pass {
  /** The transactions of each table, as JSON. */
  places: string | null
  isForeign: boolean
  isMoved: boolean
  /** The place is lost: another server, or nobody has read for longer than a turn. */
  isLost: boolean
  cursor: string
  snapshot: string
  lines: string | null
}

/* What is wrong with the circles is said once, by the pod that tells the tabs. */
const silent = (): void => {}

const placed = (frame: Frame, at: string | undefined): Frame =>
  at === undefined ? frame : { t: frame.t, d: { ...('d' in frame && isFields(frame.d) && frame.d), at } }

const parse = (lines: string | null): LogRow[] => {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- made by `linesUnseenBy` */
  return lines === null ? [] : (JSON.parse(lines) as LogRow[])
}

/* postgres.js answers with the rows themselves. */
export async function rowOf<Row>(answer: PromiseLike<unknown>): Promise<Row | undefined> {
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
  /* A pooler or a primary that is being replaced is back in seconds, and every pod of every project meets it. */
  const isYoung = createTransientGate()
  const say = (what: string, error: unknown): void => {
    const cause = rootCauseMessage(error)
    const level = isTransientPgError(error) && isYoung() ? 'info' : 'warn'
    if (throttle(`${level} ${what}${cause}`) !== undefined) logger[level](what, { error: cause })
  }

  /* Of the pass under way: said again after a failure, it is counted once. */
  let fallen: (readonly [table: string, reason: Reason])[] = []

  function everybody(table: string, reason: Reason, error?: unknown): void {
    fallen.push([table, reason])
    if (error !== undefined) say(`the circles of ${table} are not known, everybody is told`, error)
    else if (throttle(`${table} ${reason}`) !== undefined) logger.info(`everybody is told of ${table}`, { reason })
  }

  function notCircle(table: string, circle: unknown): void {
    if (throttle(`${table} circle`) === undefined) return
    logger.error(`circlesOf of ${table} gives what is not a circle, and nobody can be in it: make circles of ids`, {
      circle: String(circle),
    })
  }

  const spares = JSON.stringify(
    Object.fromEntries(watchedOf(tables).flatMap(([name, entry]) => [[name, spareIdOf(entry)]])),
  )
  const listeners = new Map<string, OnRows[]>()
  const hearers: OnTold[] = []
  const isHeard = (): boolean => listeners.size > 0 || hearers.length > 0
  const messagesOf = (lines: readonly LogRow[]): ChangesMessage[] => mergeChanges(tables, lines, everybody, notCircle)
  /* The cursor of `onRows`: what this very pod has seen. */
  let seen: { snapshot: string; server: string; at: number } | undefined

  /* After a failover the cursor in the memory may be ahead of the database, and not for long: once the new server has given as many numbers
     as were lost, only its name tells that they are other transactions. */
  function tellPod({ snapshot, server: name, isAhead: isBeyond, isAsleep, lines }: Look): void {
    const isLost = seen?.server !== name || isBeyond || performance.now() - seen.at > TURN_MS
    const news = isLost ? undefined : parse(lines)
    const changed = news && idsByTable(tables, news)
    /* Changes made meanwhile are nowhere: the first look at a log that is written again begins anew. */
    seen = isAsleep ? undefined : { snapshot, server: name, at: performance.now() }
    for (const [table, handlers] of listeners) {
      if (changed?.has(table) === false) continue
      for (const handler of handlers) {
        try {
          handler(changed?.get(table))
        } catch (error) {
          say(`onRows of ${table} threw`, error)
        }
      }
    }
    if (hearers.length === 0 || news?.length === 0) return
    const messages = news && mergeChanges(tables, news, silent, silent)
    for (const hearer of hearers) hearer(messages)
  }

  /* The last look, if it has found nothing: neither the cursor nor this pod lacked anything of `snapshot`. */
  let quiet: { snapshot: string; at: number } | undefined

  /* THE ONE QUERY OF AN IDLE POD, four times a second in every pod of every project of the server. Postgres plans it anew each time, and the
     whole look costs it three times as much. `undefined`: it takes the whole one. */
  async function glance(): Promise<Look | undefined> {
    const known = quiet
    /* Also when this very query fails. */
    quiet = undefined
    const isLate = (): boolean => known !== undefined && performance.now() - known.at > GLANCE_MS
    if (known === undefined || isLate() || (isHeard() && seen === undefined)) return undefined
    const former = sql`${known.snapshot}::text::pg_snapshot`
    const found = await rowOf<Omit<Look, 'isAhead' | 'lines' | 'server'>>(
      db.execute(sql`
        select exists(select from ${log} where tx >= pg_snapshot_xmax(${former}))
            or exists(select from ${log} where tx = any(array(select pg_snapshot_xip(${former})))) as "isNew",
          ${isOld} as "isDue", ${TIMES}
        from ${reader} limit 1`),
    )
    if (found === undefined || found.isNew || isLate() || endOf(found.snapshot) < endOf(known.snapshot))
      return undefined
    return { ...found, isAhead: false, server: seen?.server ?? '', lines: null }
  }

  async function lookThrough(): Promise<Look> {
    const own = sql`${isHeard() ? (seen?.snapshot ?? null) : null}::text::pg_snapshot`
    const found = await rowOf<Look>(
      db.execute(sql`
        select (select true from ${unseenBy(sql`cursor`)} order by tx limit 1) is not null as "isNew",
          ${isOld} or ${isForeign} or reader.server <> ${server} as "isDue",
          ${isAhead(own)} as "isAhead", ${server} as server, ${TIMES},
          ${linesUnseenBy(own, spares)} as lines
        from ${reader} limit 1`),
    )
    if (found === undefined) throw new Error(`${READER} is empty`)
    return found
  }

  /** `isLikely`: there is something new, as after a write of this process. */
  async function look(isLikely: boolean): Promise<Look> {
    const found = (isLikely ? undefined : await glance()) ?? (await lookThrough())
    if (isHeard()) tellPod(found)
    /* What is due for another reason than its age is known to the whole look alone. */
    const isQuiet = !found.isNew && !found.isAsleep && (publish === undefined || !found.isDue)
    quiet = isQuiet ? { snapshot: found.snapshot, at: performance.now() } : undefined
    return found
  }

  /* One look after another, or an older one would take the cursor of `onRows` back. Whoever asks while one is under way shares the next. */
  let last: Promise<Look | void> = Promise.resolve()
  let coming: Promise<Look> | undefined
  const lookAnew = (isLikely = false): Promise<Look> =>
    (coming ??= last
      .catch(() => {})
      .then(() => {
        coming = undefined
        const own = look(isLikely)
        last = own
        return own
      }))

  /* The log is written again before anybody is told to read everything: a change between the two would be in neither. The turn is due
     still. */
  const awaken = () =>
    db.execute(sql`
      update ${reader} set turned_at = now() - ${TURN}::interval - interval '1 second' where turned_at < now() - ${ASLEEP}::interval`)

  /* What was told by the turn before is deleted. While the gate is silent the cursor stands still and the log would grow without an end: what
     has come by now then goes at the next turn, told or not, everybody will be asked to read again. One pod does it, the rest pass by. The
     turn is over when nothing is left to delete, until then every look takes the next portion. */
  const turn = () =>
    db.execute(sql`
      with old as materialized (
        select past, case when saved_at < now() - ${TURN}::interval then pg_current_snapshot() else cursor end as next
        from ${reader} where turned_at < now() - ${TURN}::interval for update skip locked
      ), gone as (
        delete from ${log} where ctid = any(array(
          select log.ctid from ${log}, old where tx < pg_snapshot_xmax(past) and pg_visible_in_snapshot(tx, past) order by tx limit ${PORTION}
        )) returning 1
      )
      update ${reader} set turned_at = now(), past = old.next from old where (select count(*) from gone) < ${PORTION}`)

  /* Nobody is left with old data: what the gate does not take as it is, for want of room or for good, is said to everybody without circles.
     Answers with the topics it has refused even so. */
  async function tell(
    messages: readonly Required<ChangesMessage>[],
    publishing: Publish,
    ages: ReadonlyMap<string, number>,
  ): Promise<ReadonlySet<string>> {
    const fates = await publishing(messages, undefined, ages)
    const said = Map.groupBy(messages, (_, index) => fates[index]!)
    const marks = Map.groupBy([...(said.get('full') ?? []), ...(said.get('refused') ?? [])], ({ frame }) => frame.t)
    const again = Array.from(marks, ([t, [first]]): ChangesMessage => {
      everybody(t, 'full')
      return { to: ['all'], frame: { t }, key: `${first!.key}*` }
    })
    const known = again.length > 0 ? await publishing(again, CALL_MS, ages) : []
    if (said.has('lost') || known.includes('lost') || known.includes('full'))
      throw new Error('the gate has not taken them')
    return new Set(again.flatMap(({ frame }, index) => (known[index] === 'told' ? [] : [frame.t])))
  }

  /** `false`: another pod is at it. */
  const pass = (publishing: Publish): Promise<boolean> =>
    db.transaction(async (tx) => {
      /* The cursor is read by a statement of its own after the lock: the one that takes the lock may still see the cursor of before the
         last pass. A pod that froze in the middle does not hold the others for ever. */
      const [locked, found] = await Promise.all([
        rowOf<{ isMine: boolean }>(
          tx.execute(sql`
            select pg_try_advisory_xact_lock(${sql.raw(String(LOCK_KEY))}) as "isMine",
              set_config('jit', 'off', true), set_config('idle_in_transaction_session_timeout', ${String(PASS_HELD_MS)}, true)`),
        ),
        rowOf<Pass>(
          tx.execute(sql`
            select "isForeign", "isMoved", "isLost", cursor::text as cursor, pg_current_snapshot()::text as snapshot,
              case when not "isLost" then ${linesUnseenBy(sql`cursor`, spares)} end as lines,
              case when not "isLost" then ${placesOf(sql`cursor`)} end as places
            from (
              select cursor, ${isForeign} as "isForeign", reader.server <> ${server} as "isMoved",
                ${isForeign} or reader.server <> ${server} or saved_at < now() - ${TURN}::interval as "isLost"
              from ${reader} limit 1
            ) as place`),
        ),
      ])
      if (locked?.isMine !== true || found === undefined) return false

      const readAt = performance.now()
      fallen = []
      const lines = parse(found.lines)
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- made by `placesOf` */
      const places = JSON.parse(found.places ?? '{}') as Partial<Record<string, string>>
      const written = new Map(lines.map(([tab, , times]) => [tab, times]))
      /* A pass that was told in part is repeated whole, by any pod. While the cursor stands a table is only written to more: its messages have
         the same keys if it was not, and new ones if it was. */
      const keyOf = ({ to, frame }: ChangesMessage): string =>
        createHash('sha1')
          .update(JSON.stringify([found.cursor, written.get(frame.t), frame, to.toSorted()]))
          .digest('base64url')
      const messages = found.isLost
        ? [{ to: ['all'] as const, frame: { t: '@resync' } as const, key: randomUUID() }]
        : messagesOf(lines).map(({ to, frame }) => ({
            to,
            frame: placed(frame, places[frame.t]),
            key: keyOf({ to, frame }),
          }))
      const ages = new Map(lines.map(([tab, , , age = 0]) => [tab, age]))
      const refused =
        messages.length > 0 ? await withDeadline(tell(messages, publishing, ages), PASS_MS) : new Set<string>()
      if (refused === EXPIRED) throw new Error('the gate has not answered in time')
      if (found.isLost && !refused.has('@resync')) {
        count('resyncs', 1, found.isForeign ? 'foreign' : found.isMoved ? 'moved' : 'late')
      }
      for (const [table, reason] of fallen) if (!refused.has(table)) count('told_everybody', 1, table, reason)
      for (const [table, age] of ages) {
        if (refused.has(table)) continue
        count('changes', written.get(table) ?? 1, table)
        observe('fresh', (age + performance.now() - readAt) / 1000, 'told')
      }
      const snapshot = sql`${found.snapshot}::text::pg_snapshot`
      if (found.isForeign) await tx.execute(sql`delete from ${log}`)
      /* A clock that has gone back leaves both times in the future. */
      await tx.execute(sql`
        update ${reader} set cursor = ${snapshot}, saved_at = clock_timestamp(), server = ${server},
          free_at = case when saved_at > clock_timestamp() then now() else greatest(free_at, now()) end
            + make_interval(secs => ${priceOf(messages) / CIRCLES_PER_S}::float8)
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

  interface Rest {
    ms: number
    /** A write does not cut it short. */
    isFirm?: boolean
  }

  async function tellNew(found: Look, publishing: Publish): Promise<Rest> {
    if (!found.isNew && !found.isDue) return { ms: POLL_MS }
    /* Told in the future: the clock of the database has gone back, and the wait would be as long as the way it went. */
    const early = found.age < 0 ? 0 : Math.max(PACE_MS - found.age, found.owed)
    /* `onRows` goes on hearing meanwhile. */
    if (early > 0) return { ms: Math.min(early, POLL_MS), isFirm: true }
    return (await pass(publishing)) ? { ms: POLL_MS } : { ms: BUSY_MS, isFirm: true }
  }

  /** One look and what it asks for; answers how long to wait before the next one. */
  async function round(isLikely: boolean): Promise<Rest> {
    let found = await lookAnew(isLikely)
    if (found.isAsleep) {
      await awaken()
      found = await lookAnew()
    }
    try {
      return publish === undefined ? { ms: POLL_MS } : await tellNew(found, publish)
    } finally {
      /* After the pass, so that a log that cannot be cleaned is still told, and also when it has failed: a silent gate must not fill the disk. */
      if (found.isTurn) await turn()
    }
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
      let next: Rest
      const isLikely = isWoken
      isWoken = false
      try {
        // oxlint-disable-next-line no-await-in-loop -- one after another on purpose
        next = await round(isLikely)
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
      running = outside(run)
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
    onTold(hearer) {
      hearers.push(hearer)
    },
    async caughtUp() {
      if (isHeard()) await outside(() => lookAnew())
    },
    measure,
  }
}
