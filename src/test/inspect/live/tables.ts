/* WHAT TABLES A QUERY IS MADE OF, by the database itself: the plan has views, sub-queries, CTEs and policies already taken apart, which no
   reading of the text can do. */

import type { Sql } from 'postgres'

import { SCHEMA_NAME } from '../../../realtime/changes/schema.ts'

/** A table whose changes are told. */
export interface Table {
  /** Its name in `meta.live`. */
  word: string
  /** `"public"."orders"` */
  address: string
}

export interface MadeOf {
  /** Word of a watched table → through what it is read, when the text of the query does not have it: a function. */
  words: ReadonlyMap<string, string | undefined>
  /** The same of the tables nobody is told of, by their name in the database. */
  unwatched: ReadonlyMap<string, string | undefined>
  /** Watched tables the query itself writes to. */
  written: ReadonlySet<string>
  /** What could not be found out. */
  notes: readonly string[]
}

interface Relation {
  address: string
  /** Null: of a queue or a migrator, no table of the project. */
  name: string | null
  kind: string
  word: string | null
}
interface Routine {
  oid: string
  name: string
  body: string | null
  /** Of a function with a parsed body: the database keeps what it depends on. */
  made: string[]
}
type Plan = Readonly<Record<string, unknown>>

const EXPLAINED = /^(?:select|with|table|values|insert|update|delete|merge|\()/iu
const COMMENTS = /--[^\n]*|\/\*.*?\*\//gsu
const LITERALS = /'(?:[^']|'')*'/gu
const CALLS = /(?<name>"[^"]+"|\w+)\(/gu
/* No comma: the list after `select` would give columns for tables. */
const SOURCES = /\b(?:from|join)\s+(?:only\s+|lateral\s+)*(?<name>(?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)(?!\s*\()/giu

const bare = (name: string): string => name.replaceAll('"', '')
const isPlan = (value: unknown): value is Plan => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Relations a plan scans and functions its expressions call. The table a write goes to is not read by it. */
function readPlan(plan: Plan): { scanned: Set<string>; called: Set<string>; written: Set<string> } {
  const scanned = new Set<string>()
  const called = new Set<string>()
  const written = new Set<string>()
  const nameOf = (node: Plan): string => `${String(node.Schema)}.${String(node['Relation Name'])}`
  function visit(value: unknown): void {
    if (typeof value === 'string') {
      for (const { groups } of value.replaceAll(LITERALS, '').matchAll(CALLS)) called.add(bare(groups!.name!))
    } else if (Array.isArray(value)) for (const each of value) visit(each)
    else if (isPlan(value)) {
      if (value['Relation Name'] !== undefined && value['Node Type'] !== undefined) {
        ;(value['Node Type'] === 'ModifyTable' ? written : scanned).add(nameOf(value))
      }
      if (typeof value['Function Name'] === 'string') called.add(value['Function Name'])
      for (const each of Object.values(value)) visit(each)
    }
  }
  visit(plan)
  return { scanned: scanned.difference(written), called, written }
}

export async function readTables(sql: Sql) {
  /* A partition is its table: that is what has the triggers and stands in the schema of the project. */
  const relations = await sql<Array<Relation & { names: string[] }>>`
    select format('%I.%I', rootspace.nspname, root.relname) as address, root.relkind::text as kind,
      case when rootspace.nspname not in ('pgboss', 'drizzle', ${SCHEMA_NAME}) then root.relname::text end as name,
      array_agg(space.nspname || '.' || rel.relname) as names,
      (select min(proname::text) from pg_trigger join pg_proc on pg_proc.oid = tgfoid
        where tgrelid = root.oid and pronamespace = to_regnamespace(${SCHEMA_NAME}) and tgenabled = 'O') as word
    from pg_class rel join pg_namespace space on space.oid = rel.relnamespace
      join pg_class root on root.oid = coalesce(pg_partition_root(rel.oid), rel.oid)
      join pg_namespace rootspace on rootspace.oid = root.relnamespace
    where rel.relkind in ('r', 'p', 'v', 'm', 'f') and space.nspname not in ('pg_catalog', 'information_schema')
    group by 1, 2, 3, root.oid`
  const routines = await sql<Routine[]>`
    select p.oid::text as oid, p.proname as name, case when p.prosqlbody is null then p.prosrc end as body,
      array(select distinct s.nspname || '.' || c.relname from pg_depend d join pg_class c on c.oid = d.refobjid
        join pg_namespace s on s.oid = c.relnamespace
        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.refclassid = 'pg_class'::regclass
          and c.relkind in ('r', 'p', 'v', 'm', 'f')) as made
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema', ${SCHEMA_NAME}) and p.prorettype <> 'trigger'::regtype
      and not exists (select from pg_depend where classid = 'pg_proc'::regclass and objid = p.oid and deptype = 'e')`
  const byName = new Map(relations.flatMap(({ names, ...relation }) => names.map((name) => [name, relation] as const)))
  const known = new Map<string, Promise<MadeOf>>()

  /** The tables behind relations and functions. */
  async function gather(
    scanned: Iterable<string>,
    called: Iterable<string>,
    seen: Set<string>,
  ): Promise<Omit<MadeOf, 'written'>> {
    const words = new Map<string, string | undefined>()
    const unwatched = new Map<string, string | undefined>()
    const notes = new Set<string>()
    const take = (found: Omit<MadeOf, 'written'>, through?: string): void => {
      for (const [word, own] of found.words) if (!words.has(word)) words.set(word, own ?? through)
      for (const [name, own] of found.unwatched) if (!unwatched.has(name)) unwatched.set(name, own ?? through)
      for (const note of found.notes) notes.add(note)
    }
    for (const name of scanned) {
      const relation = byName.get(name)
      if (relation?.kind === 'm')
        notes.add(`материализованное представление ${name}: о его обновлении никто не говорит`)
      if (relation?.word) words.set(relation.word, undefined)
      else if (relation?.name && (relation.kind === 'r' || relation.kind === 'p'))
        unwatched.set(relation.name, undefined)
    }
    for (const routine of routines.filter(({ name }) => new Set(called).has(name))) {
      if (seen.has(routine.oid)) continue
      seen.add(routine.oid)
      const body = (routine.body ?? '').replaceAll(COMMENTS, ' ').replaceAll(LITERALS, "''")
      if (/\bexecute\b/iu.test(body)) notes.add(`функция ${routine.name} собирает запрос на ходу: её таблиц не видно`)
      const sources = [
        ...routine.made,
        ...Array.from(body.matchAll(SOURCES), ({ groups }) => bare(groups!.name!)).flatMap((name) =>
          byName.has(name) ? [name] : [...byName.keys()].filter((each) => each.endsWith(`.${name}`)),
        ),
      ]
      for (const source of new Set(sources)) {
        const { address, kind } = byName.get(source)!
        take(kind === 'v' ? await madeOf(`select * from ${address}`) : await gather([source], [], seen), routine.name)
      }
      const inner = Array.from(body.matchAll(CALLS), ({ groups }) => bare(groups!.name!))
      take(await gather([], inner, seen), routine.name)
    }
    return { words, unwatched, notes: [...notes] }
  }

  async function explain(text: string): Promise<MadeOf> {
    const none = { words: new Map(), unwatched: new Map(), written: new Set<string>() }
    if (!EXPLAINED.test(text.replaceAll(COMMENTS, ' ').trim())) return { ...none, notes: [] }
    let answer: Record<string, unknown>[]
    try {
      /* Without parameters the driver takes the simple protocol, which `$1` in a generic plan needs. A text of two statements would run
         the second one: it may write nothing. */
      answer = await sql.begin('read only', (tx) => tx.unsafe(`explain (generic_plan, verbose, format json) ${text}`))
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      return {
        ...none,
        notes: [`запрос не разобран (${why}): ${text.replaceAll(/\s+/gu, ' ').slice(0, 120)}`],
      }
    }
    const raw = answer[0]?.['QUERY PLAN']
    const { scanned, called, written } = readPlan({ plan: typeof raw === 'string' ? JSON.parse(raw) : raw })
    return {
      ...(await gather(scanned, called, new Set())),
      written: new Set([...written].flatMap((name) => byName.get(name)?.word ?? [])),
    }
  }

  /** Asked once for each text. */
  function madeOf(text: string): Promise<MadeOf> {
    const answer = known.get(text) ?? explain(text)
    known.set(text, answer)
    return answer
  }

  return {
    madeOf,
    /** Of the project: the package's own parts are proven by its own tests. */
    watched: new Map(
      relations.flatMap(({ word, address }): [string, Table][] =>
        word === null || /^"?nuxt_stack_/u.test(address) ? [] : [[word, { word, address }]],
      ),
    ),
  }
}

export type Tables = Awaited<ReturnType<typeof readTables>>
