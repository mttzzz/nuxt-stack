/* TOUCHES ROWS OF THE STAND'S DATABASE, as anybody's write would, and leaves the data as they were. A change that stands to be looked at
   is made and undone by one statement of the database: it has the undo from the start, and ends it whatever becomes of the inspection. */

import type { Sql, TransactionSql } from 'postgres'

import { LOG, READER } from '../../../realtime/changes/schema.ts'
import { quoted } from '../../../realtime/changes/triggers.ts'
import { type Days, daysOfRow, united } from '../../../realtime/days.ts'
import { type Allowance, ENDLESS, until } from '../wait.ts'
import type { Table } from './tables.ts'

type Json = Readonly<Record<string, unknown>>

export interface Row {
  table: Table
  /** The value of a primary key of one column, as the messages name it. */
  id: string | undefined
  json: Json
}

interface Column {
  name: string
  type: string
  /** `E` for an enum. */
  sort: string
  isKey: boolean
  isUnique: boolean
  /** Refers to another table: another value would have to exist there. */
  isLink: boolean
  isWritable: boolean
  /** The database gives the value itself when none is said. */
  isGiven: boolean
}

interface Shape {
  columns: Column[]
  keys: string[]
  /** Other tables refer to it: a row cannot be taken out for a moment. */
  isReferred: boolean
}

type Query = Pick<Sql, 'unsafe'>

/** The most that a message names. */
const ROWS_MAX = 50
/* A table of a stand is small; whoever fills it with a million rows does not wait for them here. */
const LOOKED_AT = 20_000
/** The reader looks four times a second; more than this, even on a busy machine, and nobody reads the changes. */
const TOLD_MS = 30_000

/* Advisory locks of the inspection, in the database of the stand. */
const LOCKS = 1_853_057_390
/** One tab of one inspection touches rows at a time. */
const TURN = 1
/** A changed row stands: from before the change until after the restore, which outlives a killed inspection. */
const STANDING = 2
/** The inspection is looking at the changed row: the restore waits for it. */
const LOOKING = 3
/** Shared by those who open pages; whoever leaves a row changed has it alone: it may be a right of the person they all are. */
const PEACE = 4
/** A setting of the session: the rows the statements are about, as JSON. */
const ROWS = 'nuxt_stack_inspect.rows'
/** A setting of the session: the transaction of the restore. */
const RESTORED = 'nuxt_stack_inspect.tx'
/* Nothing may stop the statement that undoes: no deadline, no look whether the client is there, and not a word to one that may be gone. */
const PATIENT = `select set_config(name, case name when 'client_min_messages' then 'error' else '0' end, false) from pg_settings
  where name in ('client_min_messages', 'client_connection_check_interval', 'statement_timeout', 'lock_timeout', 'transaction_timeout')`
const AWAITED = `select from pg_locks where locktype = 'advisory' and classid = ${LOCKS} and objid = ${LOOKING} and objsubid = 2
  and not granted and database = (select oid from pg_database where datname = current_database())`

/* Another value of the same type, as near to the former one as it can be: a check on the length or the form often lets it through. */
function otherOf({ name, type, sort }: Column): string | undefined {
  const column = quoted(name)
  if (sort === 'E') {
    const none = `null::${type}`
    return `case when ${column} = enum_last(${none}) then enum_first(${none}) else enum_last(${none}) end`
  }
  if (/^(?:text|character)/u.test(type)) {
    return `coalesce(left(${column}, -1), '') || case when right(${column}, 1) = 'x' then 'y' else 'x' end`
  }
  if (/^(?:smallint|integer|bigint|numeric|real|double)/u.test(type)) return `coalesce(${column}, 0) + 1`
  if (type === 'boolean') return `not coalesce(${column}, false)`
  if (type === 'date') return `coalesce(${column}, current_date) + 1`
  if (type.startsWith('timestamp')) return `coalesce(${column}, now()) + interval '1 day'`
  if (type === 'jsonb') return `coalesce(${column}, '{}') || '{"touched": true}'`
  return undefined
}

/** A way to change a row and to put it back. */
export interface Way {
  /** In words, for the finding. */
  what: string
  /** Statements of SQL and of PL/pgSQL alike, about the rows in `ROWS`. */
  change: string
  restore: string
  /** `change` leaves a row of its own in `ROWS`, and that one is taken back. PL/pgSQL alone. */
  isCopy?: true
}

const savedOf = (address: string): string =>
  `jsonb_populate_recordset(null::${address}, current_setting('${ROWS}')::jsonb)`

/** Reads the rows again in the transaction that changes them and holds them: what stands at that moment is what is put back. */
function formerOf({ address }: Table, { keys }: Shape): string | undefined {
  if (keys.length === 0) return undefined
  const listed = keys.map(quoted).join(', ')
  return `set_config('${ROWS}', coalesce(jsonb_agg(to_jsonb(f)), '[]')::text, false) from (select t.* from ${address} t
    where (${keys.map((key) => `t.${quoted(key)}`).join(', ')}) in (select ${listed} from ${savedOf(address)}) for update) as f`
}

/* Rehearsed first and rolled back: what could not be undone is not done. */
const programOf = (former: string | undefined, { change, restore }: Way): string => `do $nuxt_stack$
#variable_conflict use_column
declare nuxt_stack_made text;
begin
  perform pg_advisory_lock(${LOCKS}, ${STANDING});
  ${former === undefined ? '' : `perform ${former};`}
  begin
    ${change};
    if not found then raise exception 'nothing was changed'; end if;
    ${restore};
    if not found then raise exception 'nothing was restored'; end if;
    raise sqlstate 'NS001';
  exception when sqlstate 'NS001' then null;
  end;
  ${change};
  commit;
  perform pg_advisory_lock(${LOCKS}, ${LOOKING});
  perform pg_advisory_unlock(${LOCKS}, ${LOOKING});
  ${restore};
  perform set_config('${RESTORED}', coalesce((select tx::text from ${LOG} where tx = pg_current_xact_id() limit 1), ''), false);
  commit;
end
$nuxt_stack$`

/** One of each kind first: the rows of one owner say less than those of several. */
function spread(rows: readonly Row[], { columns }: Shape): Row[] {
  const links = columns.filter(({ isLink }) => isLink).map(({ name }) => name)
  const kinds = [...Map.groupBy(rows, ({ json }) => JSON.stringify(links.map((name) => json[name]))).values()]
  return Array.from({ length: Math.max(0, ...kinds.map(({ length }) => length)) }).flatMap((_, turn) =>
    kinds.flatMap((kind) => kind.slice(turn, turn + 1)),
  )
}

/** The transaction, if anything is told of it: of a column that is declared noise nothing is. */
async function toldOf(tx: Query): Promise<string | undefined> {
  const [mark] = await tx.unsafe<Array<{ id: string }>>(
    `select tx::text as id from ${LOG} where tx = pg_current_xact_id() limit 1`,
  )
  return mark?.id
}

export const nameOfRow = ({ word }: Table, id: string | undefined): string => `${word} ${id ?? ''}`

/** The days of the touched rows, by their ids; empty when the table names none, or the log says nothing of single rows. */
async function daysOfEach(tx: Query, rows: readonly Row[]): Promise<Map<string, Days>> {
  const { word } = rows[0]!.table
  const lines = await tx.unsafe<Array<{ rows: Record<string, unknown>[] | null }>>(
    `select rows from ${LOG} where tx = pg_current_xact_id() and tab = $1`,
    [word],
  )
  const values = lines.flatMap((line) => line.rows ?? [{}])
  const ids = new Set(rows.map(({ id }) => id))
  /* The log has the names of the code, and which of them is the key it does not say. */
  const key = Object.keys(values[0] ?? {}).find(
    (name) => ids.symmetricDifference(new Set(values.map((value) => String(value[name])))).size === 0,
  )
  if (key === undefined || values.some((value) => daysOfRow(value) === undefined)) return new Map()
  const byId = Map.groupBy(values, (value) => String(value[key]))
  return new Map([...byId].map(([id, own]) => [id, united(own.map((value) => daysOfRow(value)!))]))
}

export function createRows(sql: Sql) {
  const shapes = new Map<string, Promise<Shape>>()

  async function readShape({ address }: Table): Promise<Shape> {
    const columns = await sql<Array<Column & { isReferred: boolean }>>`
      select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, t.typtype as sort,
        coalesce(bool_or(i.indisprimary), false) as "isKey", coalesce(bool_or(i.indisunique), false) as "isUnique",
        exists (select from pg_constraint where conrelid = a.attrelid and contype = 'f' and a.attnum = any(conkey)) as "isLink",
        a.attgenerated = '' and a.attidentity <> 'a' as "isWritable",
        a.attgenerated <> '' or a.attidentity <> '' or a.atthasdef as "isGiven",
        exists (select from pg_constraint where confrelid = a.attrelid and contype = 'f') as "isReferred"
      from pg_attribute a join pg_type t on t.oid = a.atttypid
        left join pg_index i on i.indrelid = a.attrelid and a.attnum = any(i.indkey)
      where a.attrelid = to_regclass(${address}) and a.attnum > 0 and not a.attisdropped
      group by a.attrelid, a.attnum, a.attname, a.atttypid, a.atttypmod, a.attgenerated, a.attidentity, a.atthasdef, t.typtype
      order by a.attnum`
    return {
      columns,
      keys: columns.filter(({ isKey }) => isKey).map(({ name }) => name),
      isReferred: columns.some(({ isReferred }) => isReferred),
    }
  }
  function shapeOf(table: Table): Promise<Shape> {
    const shape = shapes.get(table.address) ?? readShape(table)
    shapes.set(table.address, shape)
    return shape
  }

  /** The columns whose values are on the page come first. */
  function waysOf(
    { address }: Table,
    { columns, keys, isReferred }: Shape,
    isShown: (column: string) => boolean,
  ): Way[] {
    const saved = savedOf(address)
    const same = keys.map((key) => `t.${quoted(key)} = s.${quoted(key)}`).join(' and ')
    const written = columns.filter(({ isWritable, isKey }) => isWritable && !isKey)
    const restore = `update ${address} t set ${written.map(({ name }) => `${quoted(name)} = s.${quoted(name)}`).join(', ')}
      from ${saved} s where ${same}`
    const updates = written.flatMap((column): (Way & { rank: number })[] => {
      const other = column.isLink ? undefined : otherOf(column)
      if (other === undefined || keys.length === 0) return []
      const rank = Number(!isShown(column.name)) * 2 + Number(column.isUnique || column.type === 'jsonb')
      const change = `update ${address} t set ${quoted(column.name)} = ${other}
        where (${keys.map((key) => `t.${quoted(key)}`).join(', ')}) in (select ${keys.map(quoted).join(', ')} from ${saved})`
      return [{ what: `столбец ${column.name}`, change, restore, rank }]
    })
    const listOf = (list: readonly Column[]): string => list.map(({ name }) => quoted(name)).join(', ')
    const stored = listOf(columns.filter(({ isWritable, isKey }) => isWritable || isKey))
    /* A table of links has nothing to change in a row: such rows only come and go. */
    const whole: Way[] = isReferred
      ? []
      : [
          {
            what: 'её нет',
            change:
              keys.length > 0
                ? `delete from ${address} t using ${saved} s where ${same}`
                : `delete from ${address} where ctid in (select distinct on (to_jsonb(t)) ctid from ${address} t
                    where to_jsonb(t) in (select to_jsonb(s) from ${saved} s))`,
            restore: `insert into ${address} (${stored}) overriding system value select ${stored} from ${saved}`,
          },
        ]
    /* A number of rows says nothing of what is written in them. */
    const isCopied = keys.length > 0 && columns.every(({ isKey, isGiven }) => !isKey || isGiven)
    const copy: Way[] = isCopied
      ? [
          {
            what: 'прибавилась такая же',
            change: `insert into ${address} as t (${listOf(written)}) select ${listOf(written)} from ${saved}
              returning set_config('${ROWS}', jsonb_build_array(to_jsonb(t))::text, false) into nuxt_stack_made`,
            restore: `delete from ${address} t using ${saved} s where ${same}`,
            isCopy: true,
          },
        ]
      : []
    return [...updates.toSorted((a, b) => a.rank - b.rank), ...whole, ...copy]
  }

  /** Every trigger fires and the data are the same: whoever reads meanwhile sees nothing. `false`: no change of these rows is one. */
  async function flicker(tx: TransactionSql, rows: readonly Row[]): Promise<boolean> {
    const { table } = rows[0]!
    const shape = await shapeOf(table)
    await tx.unsafe(`select set_config('${ROWS}', $1, false)`, [JSON.stringify(rows.map(({ json }) => json))])
    const former = formerOf(table, shape)
    if (former !== undefined) await tx.unsafe(`select ${former}`)
    for (const { change, restore, isCopy } of waysOf(table, shape, () => false)) {
      /* The messages would name the copies. */
      if (isCopy) continue
      try {
        await tx.savepoint(async (point) => {
          await point.unsafe(change)
          /* A column nobody is told of, or a trigger of the project that has put the former value back. */
          const [told] = await point.unsafe(`select from ${LOG} where tx = pg_current_xact_id() and tab = $1 limit 1`, [
            table.word,
          ])
          if (!told) throw new Error('not told')
          await point.unsafe(restore)
        })
        return true
      } catch {
        /* A constraint of the project: another column. */
      }
    }
    return false
  }

  /** Works while a connection of its own holds the locks. A lock awaited when the time is up is given up, and none is asked for after. */
  async function holding<T>(locks: readonly string[], work: () => Promise<T>, { signal, turn }: Allowance): Promise<T> {
    const holder = await sql.reserve()
    try {
      await holder.unsafe(PATIENT)
      for (const lock of locks) await turn(holder.unsafe(lock).signal(signal))
      return await work()
    } finally {
      await holder.unsafe('select pg_advisory_unlock_all()')
      holder.release()
    }
  }

  let isClosed = false
  /** Undoes the change that stands now. */
  let standing: (() => Promise<unknown>) | undefined
  let last: Promise<unknown> = Promise.resolve()
  /** Of the turn that is taken now: rows are touched inside one. */
  let taken = ENDLESS

  /**
   * Makes the change and leaves it standing until the answer is called, which puts the row back and answers with the transaction of
   * that. `undefined`: this way the row cannot be changed.
   */
  async function stand(program: string, rows: string): Promise<(() => Promise<string | undefined>) | undefined> {
    const looker = await sql.reserve()
    const writer = await sql.reserve()
    const release = async (): Promise<void> => {
      await writer.unsafe('select pg_advisory_unlock_all()')
      await looker.unsafe('select pg_advisory_unlock_all()')
      writer.release()
      looker.release()
    }
    await looker.unsafe(`select pg_advisory_lock(${LOCKS}, ${LOOKING})`)
    await writer.unsafe(PATIENT)
    await writer.unsafe(`select set_config('${ROWS}', $1, false)`, [rows])
    /* `close` may have come meanwhile. Nothing is awaited from here until it can undo what is begun. */
    if (isClosed) {
      await release()
      return undefined
    }
    let isOver = false
    const done = writer
      .unsafe(program)
      .then(
        () => undefined,
        (error: unknown) => error,
      )
      .finally(() => {
        isOver = true
      })
    let undone: Promise<{ failure: unknown; tx: string | undefined }> | undefined
    const undo = () =>
      (undone ??= (async () => {
        await looker.unsafe(`select pg_advisory_unlock(${LOCKS}, ${LOOKING})`)
        const failure = await done
        const [found] = await writer.unsafe<Array<{ tx: string | null }>>(
          `select current_setting('${RESTORED}', true) as tx`,
        )
        await release()
        return { failure, tx: found?.tx || undefined }
      })())
    standing = undo
    const isAwaited = await until(async () => isOver || (await looker.unsafe(AWAITED)).length > 0, TOLD_MS)
    /* It has ended without waiting for a look: this way cannot be taken. */
    const isRefused = isOver
    if (isAwaited && !isRefused) {
      return async () => {
        const { failure, tx } = await undo()
        if (failure !== undefined) throw failure
        return tx
      }
    }
    await undo()
    if (!isAwaited) throw new Error(`изменение строки не встало за ${TOLD_MS / 1000} с — не проверено`)
    return undefined
  }

  return {
    /**
     * One tab of one inspection of the stand at a time: another's change must not pass for one's own, nor a changed row for the
     * former one. Rows are found and touched inside it, within `time`.
     */
    inTurn<T>(work: () => Promise<T>, time = ENDLESS): Promise<T> {
      const mine = time.turn(last).then(() =>
        holding(
          [
            `select pg_advisory_lock(${LOCKS}, ${TURN})`,
            /* What a killed inspection has left standing the database is undoing: no row is read before. */
            `select pg_advisory_xact_lock(${LOCKS}, ${STANDING})`,
          ],
          () => {
            taken = time
            return work()
          },
          time,
        ),
      )
      last = mine.catch(() => {})
      return mine
    },

    /** While the work goes on no row stands changed, whosever turn it is. Never asked for inside of a turn. */
    inPeace: <T>(work: () => Promise<T>, time = ENDLESS): Promise<T> =>
      holding(
        [
          `select pg_advisory_lock_shared(${LOCKS}, ${PEACE})`,
          `select pg_advisory_xact_lock_shared(${LOCKS}, ${STANDING})`,
        ],
        work,
        time,
      ),

    /** In one's turn: waits for those who open pages, and the next ones wait for the end of the work. Rows are shown inside it. */
    alone: <T>(work: () => Promise<T>): Promise<T> =>
      holding([`select pg_advisory_lock(${LOCKS}, ${PEACE})`], work, taken),

    /** Nothing is changed any more, and what stands is put back before the answer. */
    async close(): Promise<void> {
      isClosed = true
      await standing?.()
    },

    /** Rows of the table that the answers show, by their key or by what is written in them; if there are none, any. */
    async find(table: Table, shown: ReadonlySet<string>): Promise<{ rows: Row[]; isShown: boolean }> {
      const shape = await shapeOf(table)
      const [key] = shape.keys.length === 1 ? shape.keys : []
      const values = [...shown].filter((value) => !value.includes('\0'))
      const found = await sql.unsafe<Array<{ json: Record<string, unknown>; id: string | null; rank: number }>>(
        `with shown as materialized (select distinct jsonb_array_elements_text($1::text::jsonb) as value)
        select * from (
          select to_jsonb(t) as json, ${key ? `t.${quoted(key)}::text` : 'null'} as id,
            ${key ? `(t.${quoted(key)}::text in (select value from shown))::int * 1000` : '0'} + (
              select count(*) from jsonb_each_text(to_jsonb(t)) as own
              where length(own.value) > 2 and own.value in (select value from shown)
            )::int as rank
          from (select * from ${table.address} limit ${LOOKED_AT}) t
        ) as ranked order by rank desc, id desc limit ${ROWS_MAX}`,
        [JSON.stringify(values)],
      )
      const isShown = (found[0]?.rank ?? 0) > 0
      const rows = found
        .filter(({ rank }) => !isShown || rank > 0)
        .map(({ json, id }): Row => ({ table, json, id: id ?? undefined }))
      return { rows: spread(rows, shape), isShown }
    },

    /** Touches them all in one transaction; answers with it, with the days of each row by itself (a message has those of all its rows), and with
     *  the tables whose rows could not be touched. */
    async touch(
      groups: readonly (readonly Row[])[],
    ): Promise<{ tx: string | undefined; days: ReadonlyMap<string, Days>; refused: Table[] }> {
      taken.signal.throwIfAborted()
      return sql.begin(async (tx) => {
        const refused: Table[] = []
        const days = new Map<string, Days>()
        for (const rows of groups) {
          if (!(await flicker(tx, rows))) refused.push(rows[0]!.table)
          else for (const [id, own] of await daysOfEach(tx, rows)) days.set(nameOfRow(rows[0]!.table, id), own)
        }
        return { tx: await toldOf(tx), days, refused }
      })
    },

    /**
     * A line of the log that names no table: the server tells it to everybody, after whatever it has told before. Answers with its
     * transaction.
     */
    async mark(word: string): Promise<string> {
      const [line] = await sql.unsafe<Array<{ tx: string }>>(
        `insert into ${LOG} (tab) values ($1) returning tx::text`,
        [word],
      )
      return line!.tx
    },

    /** The server has told of the transaction. */
    isTold: (tx: string): Promise<boolean> =>
      until(async () => {
        const [found] = await sql.unsafe<Array<{ told: boolean }>>(
          `select pg_visible_in_snapshot($1::text::xid8, cursor) as told from ${READER}`,
          [tx],
        )
        return found?.told === true
      }, TOLD_MS),

    /**
     * Changes the row for a moment, one way after another, until `isOther` sees it in an answer: `by` is that way, `tx` the last
     * transaction that has touched the row.
     */
    async show(
      row: Row,
      shown: ReadonlySet<string>,
      isOther: () => Promise<boolean>,
    ): Promise<{ by: Way | undefined; tx: string | undefined }> {
      const shape = await shapeOf(row.table)
      const former = formerOf(row.table, shape)
      let tx: string | undefined
      let by: Way | undefined
      for (const way of waysOf(row.table, shape, (column) => shown.has(String(row.json[column])))) {
        taken.signal.throwIfAborted()
        const undo = await stand(programOf(former, way), JSON.stringify([row.json]))
        if (!undo) continue
        try {
          if (await isOther()) by = way
        } finally {
          tx = (await undo()) ?? tx
        }
        if (by) break
      }
      return { by, tx }
    },
  }
}

export type Rows = ReturnType<typeof createRows>
