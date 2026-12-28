/* TOUCHES ROWS OF THE STAND'S DATABASE, as anybody's write would, and leaves the data as they were. */

import type { Sql, TransactionSql } from 'postgres'

import { LOG, READER } from '../../../realtime/changes/schema.ts'
import { quoted } from '../../../realtime/changes/triggers.ts'
import { until } from '../wait.ts'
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
/** The reader looks four times a second; more than this, and nobody reads the changes. */
const TOLD_MS = 8_000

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
  change: string
  restore: string
  /** `change` answers with a row of its own, and that one is taken back. */
  isCopy?: true
}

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

  /** `$1` in the statements: the rows as JSON. The columns whose values are on the page come first. */
  function waysOf(
    { address }: Table,
    { columns, keys, isReferred }: Shape,
    isShown: (column: string) => boolean,
  ): Way[] {
    const saved = `jsonb_populate_recordset(null::${address}, $1::text::jsonb)`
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
              returning to_jsonb(t) as json`,
            restore: `delete from ${address} t using ${saved} s where ${same}`,
            isCopy: true,
          },
        ]
      : []
    return [...updates.toSorted((a, b) => a.rank - b.rank), ...whole, ...copy]
  }

  const run = (on: Query, text: string, rows: readonly Json[]) =>
    on.unsafe<Array<{ json: Json }>>(text, [JSON.stringify(rows)])

  /** Every trigger fires and the data are the same: whoever reads meanwhile sees nothing. `false`: no change of these rows is one. */
  async function flicker(tx: TransactionSql, rows: readonly Row[]): Promise<boolean> {
    const { table } = rows[0]!
    const saved = rows.map(({ json }) => json)
    for (const { change, restore, isCopy } of waysOf(table, await shapeOf(table), () => false)) {
      /* The messages would name the copies. */
      if (isCopy) continue
      try {
        await tx.savepoint(async (point) => {
          await run(point, change, saved)
          /* A column nobody is told of, or a trigger of the project that has put the former value back. */
          const [told] = await point.unsafe(`select from ${LOG} where tx = pg_current_xact_id() and tab = $1 limit 1`, [
            table.word,
          ])
          if (!told) throw new Error('not told')
          await run(point, restore, saved)
        })
        return true
      } catch {
        /* A constraint of the project: another column. */
      }
    }
    return false
  }

  return {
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

    /** Touches them all in one transaction; answers with it and with the tables whose rows could not be touched. */
    async touch(groups: readonly (readonly Row[])[]): Promise<{ tx: string | undefined; refused: Table[] }> {
      return sql.begin(async (tx) => {
        const refused: Table[] = []
        for (const rows of groups) {
          if (!(await flicker(tx, rows))) refused.push(rows[0]!.table)
        }
        return { tx: await toldOf(tx), refused }
      })
    },

    /** The server has told of the transaction: what a tab has not heard a moment later, it will not hear. */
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
      const ways = waysOf(row.table, await shapeOf(row.table), (column) => shown.has(String(row.json[column])))
      let tx: string | undefined
      let by: Way | undefined
      for (const way of ways) {
        const changed = await run(sql, way.change, [row.json]).catch(() => undefined)
        if (changed === undefined) continue
        const saved = way.isCopy ? changed.map(({ json }) => json) : [row.json]
        try {
          if (await isOther()) by = way
        } finally {
          tx =
            (await sql.begin(async (own) => {
              await run(own, way.restore, saved)
              return toldOf(own)
            })) ?? tx
        }
        if (by) break
      }
      return { by, tx }
    },
  }
}

export type Rows = ReturnType<typeof createRows>
