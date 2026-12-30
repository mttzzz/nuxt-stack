/* WHAT A REQUEST DID TO THE DATABASE is told by the database itself: a trigger on every table writes
   the row as it was before and as it is after. What has been read is reverted right away, so the requests
   sent are real ones, and each next one sees the previous world. */

import type { SQL } from 'bun'

import { TEST_DATABASE } from '../env.ts'

type Row = Record<string, unknown>

export interface Change {
  table: string
  /** Absent: the row was added. */
  before: Row | null
  /** Absent: the row was deleted. */
  after: Row | null
}

/** A value of a personal field, unique across the whole database. */
export interface PersonalMark {
  field: string
  /** Id of the person who has it. */
  person: string
  value: string
}

/** A place besides the people's table where a person's value of a personal field lives. Both are `'table.column'`. */
export interface PersonalSource {
  field: string
  column: string
  /** A column of the same table holding the person's id, or a column of the people's table holding the row's primary key. */
  link: string
}

/** A secret column: the name the project gave it, the tables its rows live in, and what stands there. */
export interface SecretColumn {
  name: string
  tables: readonly string[]
  column: string
  /** Rows that hold something: the primary key and every string and number of the column. */
  rows: readonly { keys: readonly (string | null)[]; values: readonly string[] }[]
}

export interface Journal {
  /** The connection: what the walk puts into the tables of the package's own parts goes by it. */
  sql: SQL
  /** Column names as they are called in requests. */
  names: () => Promise<string[]>
  /** Which of these are not in any database row. */
  missing: (values: readonly string[]) => Promise<string[]>
  /** Which of these ids stand in the table of the signed-in: the one whose key holds each of `people`. */
  persons: (people: readonly string[], ids: readonly string[]) => Promise<string[]>
  /** Which of these records already hold every one of the values they have a column for, at least one; tables may share a key. */
  holding: (ids: readonly string[], values: Readonly<Record<string, unknown>>) => Promise<string[]>
  /** Gives people unique values of personal fields: by them the field is recognized in a response, whatever it is named there. */
  plant: (
    fields: readonly string[],
    sources: readonly PersonalSource[],
    people: readonly string[],
    others: readonly string[],
  ) => Promise<PersonalMark[]>
  /** What stands in the `table.column` of the project. A column empty in every row gets marks first, if its type and keys let them in. */
  secrets: (entries: readonly string[]) => Promise<SecretColumn[]>
  /** What has been written so far remains until `close`. */
  keep: () => Promise<void>
  /** What has been written since the last time, in order; the database is reverted to its previous state. */
  take: () => Promise<Change[]>
  /** Restores everything as it was and removes the triggers. */
  close: () => Promise<void>
}

const REMOVE = 'drop schema if exists nuxt_stack_access cascade'

/* A row is stored as text: that way it comes back byte for byte, while `jsonb` would lose a NULL next to
   a json null. Time in text depends on the connection's time zone, and the one that writes is not the one
   that restores: each has its own. The restore runs with the `replica` role: under it the project's foreign
   keys and triggers are silent, and the order of rows does not matter. The trigger's name starts with a zero
   so that it is first alphabetically: the row gets into the log before anything that a cascade and other
   triggers do next.

   Of the pg-boss tables only the jobs themselves are here. The server creates queues on the first send and
   will not do it a second time: revert them and it sends nothing more until it is restarted.

   The log of changes and the place where the server has read it to are its own memory and move while a request is taken back: reverted, the
   place would meet a newer one, and what has been told would be told again. */
const INSTALL = `
${REMOVE};
create schema nuxt_stack_access;
create view nuxt_stack_access.tables as
  select c.oid::regclass as relation from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and not c.relispartition and c.relpersistence <> 't'
    and n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'nuxt_stack_access', 'nuxt_stack_realtime')
    and (n.nspname <> 'pgboss' or c.relname = 'job');
/* Tables whose primary key is one column: a record is found in them by its id. */
create view nuxt_stack_access.keyed as
  select t.relation, quote_ident(k.attname) as key from nuxt_stack_access.tables t
  join pg_index i on i.indrelid = t.relation and i.indisprimary and i.indnkeyatts = 1
  join pg_attribute k on k.attrelid = t.relation and k.attnum = i.indkey[0];
create table nuxt_stack_access.changes (
  id bigint generated always as identity primary key, relation regclass not null, before text, after text, old jsonb, new jsonb
);

create function nuxt_stack_access.record() returns trigger language plpgsql set timezone to 'UTC' as $$
begin
  insert into nuxt_stack_access.changes (relation, before, after, old, new)
  values (tg_relid, old::text, new::text, to_jsonb(old), to_jsonb(new));
  return null;
end $$;

create function nuxt_stack_access.undo(kept bigint) returns setof nuxt_stack_access.changes
language plpgsql set timezone to 'UTC' as $$
declare
  change nuxt_stack_access.changes;
  columns text;
  gone bigint;
begin
  perform set_config('session_replication_role', 'replica', true);
  /* What a request does after its answer may come in the middle: the last change is looked for anew every time. */
  loop
    select * into change from nuxt_stack_access.changes where id > kept order by id desc limit 1;
    exit when not found;
    if change.after is not null then
      execute format('delete from %1$s where ctid = (select ctid from %1$s changed where changed::text = $1 limit 1)', change.relation)
      using change.after;
      get diagnostics gone = row_count;
      continue when gone = 0 and exists (select from nuxt_stack_access.changes where id > change.id);
    end if;
    if change.before is not null then
      select string_agg(quote_ident(attname), ', ') into columns from pg_attribute
      where attrelid = change.relation and attnum > 0 and not attisdropped and attgenerated = '';
      execute format(
        'insert into %1$s (%2$s) overriding system value select %2$s from (select ($1::%1$s).*) old', change.relation, columns
      ) using change.before;
    end if;
    delete from nuxt_stack_access.changes where id = change.id;
    return next change;
  end loop;
end $$;

/* Списки приходят JSON-ом в тексте: массив драйвер отдал бы типом первого элемента. */
create function nuxt_stack_access.missing(ids text) returns setof text language plpgsql as $$
declare
  relation regclass;
  id text;
  is_here boolean;
begin
  for id in select jsonb_array_elements_text(ids::jsonb) loop
    for relation in select * from nuxt_stack_access.tables loop
      execute format('select exists (select from %s whole where strpos(whole::text, $1) > 0)', relation) into is_here using id;
      exit when is_here;
    end loop;
    if not is_here then return next id; end if;
  end loop;
end $$;

/* The ids are primary keys. A value is compared with the column its name stands for; one without a column says nothing.
   Tables may share a key, so every row that has it and such a column is returned. */
create function nuxt_stack_access.differences(ids text, wanted text) returns table (id text, differing bigint) language plpgsql as $$
declare
  target record;
begin
  for target in select * from nuxt_stack_access.keyed loop
    return query execute format(
      'select whole.%2$s::text, fields.differing from %1$s whole, lateral (
         select count(*) as named, count(*) filter (where held.value <> asked.value) as differing
         from jsonb_each($2) asked join jsonb_each(to_jsonb(whole)) held on lower(replace(held.key, ''_'', '''')) = lower(asked.key)
       ) fields
       where whole.%2$s::text in (select jsonb_array_elements_text($1)) and fields.named > 0',
      target.relation, target.key) using ids::jsonb, wanted::jsonb;
  end loop;
end $$;

/* The table of the signed-in is the one whose key holds each of them; whoever else stands in it is a person as well. */
create function nuxt_stack_access.persons(people text, ids text) returns setof text language plpgsql as $$
declare
  target record;
begin
  for target in select * from nuxt_stack_access.keyed loop
    return query execute format(
      'select whole.%2$s::text from %1$s whole
       where whole.%2$s::text in (select jsonb_array_elements_text($2))
         and (select count(*) from %1$s where $1 ? %2$s::text) = (select count(distinct value) from jsonb_array_elements_text($1))',
      target.relation, target.key) using people::jsonb, ids::jsonb;
  end loop;
end $$;

/* Writes a mark of the column's type, a value nobody had, into the rows of one person; null — the person has none. */
create function nuxt_stack_access.put(relation regclass, attribute text, kind text, row_filter text, person text, number int)
returns text language plpgsql as $$
declare
  mark text := case
    when kind ~ '^(date|timestamp)' then (date '1901-01-01' + number)::text
    when kind ~ '^(text|character)' then '+37529' || (9000000 + number)
    else (71300000 + number)::text
  end;
  changed int;
begin
  /* Noon: the same day in every time zone. */
  execute format('update %s set %I = $1::%s where %s', relation, attribute, kind, row_filter)
  using mark || case when kind ~ '^(date|timestamp)' then ' 12:00' else '' end, person;
  get diagnostics changed = row_count;
  return case when changed > 0 then mark end;
end $$;

create function nuxt_stack_access.plant(fields text, linked text, people text, others text)
returns table (field text, person text, value text) language plpgsql as $$
declare
  target record;
  source record;
  is_people boolean;
  is_placed boolean;
  owner_key text;
  row_key text;
  row_filter text;
  kind text;
  number int := 0;
begin
  for target in
    select f.name, t.relation, a.attname as attribute, format_type(a.atttypid, null) as type, t.key
    from nuxt_stack_access.keyed t
    join pg_attribute a on a.attrelid = t.relation and a.attnum > 0 and not a.attisdropped
    join jsonb_array_elements_text(fields::jsonb) f (name) on lower(f.name) = lower(replace(a.attname, '_', ''))
  loop
    /* A person's field lies in a table where the person is the primary key: the phone of their client is not their phone. */
    execute format('select exists (select from %s where $1 ? %s::text)', target.relation, target.key) into is_people
    using people::jsonb;
    continue when not is_people;
    field := target.name;
    for person in
      execute format('select %1$s::text from %2$s where $1 ? %1$s::text', target.key, target.relation)
      using people::jsonb || others::jsonb
    loop
      number := number + 1;
      value := nuxt_stack_access.put(target.relation, target.attribute, target.type, target.key || '::text = $2', person, number);
      return next;
    end loop;
  end loop;

  /* A copy of a field elsewhere: the row is the person's by a column of its own or by one of the people's table. */
  for source in
    select * from jsonb_to_recordset(linked::jsonb)
      as s (field text, relation regclass, attribute text, owner regclass, through text, link text)
  loop
    select format_type(a.atttypid, null) into kind from pg_attribute a
    where a.attrelid = source.relation and a.attname = source.attribute;
    if source.owner = source.relation then
      row_filter := format('%I::text = $2', source.through);
    else
      select quote_ident(k.attname) into owner_key from pg_index i
      join pg_attribute k on k.attrelid = i.indrelid and k.attnum = i.indkey[0]
      where i.indrelid = source.owner and i.indisprimary and i.indnkeyatts = 1;
      is_people := false;
      if owner_key is not null then
        execute format('select exists (select from %s where $1 ? %s::text)', source.owner, owner_key) into is_people
        using people::jsonb;
      end if;
      if not is_people then
        raise exception 'personal.%: % links neither % nor a table of people', source.field, source.link, source.relation;
      end if;
      select quote_ident(k.attname) into row_key from pg_index i
      join pg_attribute k on k.attrelid = i.indrelid and k.attnum = i.indkey[0]
      where i.indrelid = source.relation and i.indisprimary and i.indnkeyatts = 1;
      row_filter := format('%s::text = (select %I::text from %s where %s::text = $2)', row_key, source.through, source.owner, owner_key);
    end if;
    is_placed := false;
    field := source.field;
    for person in select jsonb_array_elements_text(people::jsonb || others::jsonb) loop
      number := number + 1;
      value := nuxt_stack_access.put(source.relation, source.attribute, kind, row_filter, person, number);
      continue when value is null;
      is_placed := true;
      return next;
    end loop;
    if not is_placed then
      raise exception 'personal.%: no person''s row in % through %', source.field, source.relation, source.link;
    end if;
  end loop;
end $$;

/* Every string and number of a secret column, at any depth, row by row with the row's primary key. Empty in every row, the column gets a
   mark per row first: the project's own triggers and keys are in force, and a key, a check or the type saying no leaves it as it was. */
create function nuxt_stack_access.held(relation regclass, attribute text) returns table (keys jsonb, leaves jsonb)
language plpgsql as $$
declare
  is_filled boolean;
  target record;
  kind record;
  key_columns text;
begin
  execute format('select exists (select from %s where %I::text not in ('''', ''{}'', ''[]'', ''null''))', relation, attribute)
  into is_filled;
  if not is_filled then
    select format_type(a.atttypid, a.atttypmod) as name, t.typcategory as category into kind
    from pg_attribute a join pg_type t on t.oid = a.atttypid where a.attrelid = relation and a.attname = attribute;
    begin
      for target in execute format('select tableoid, ctid from %s limit 100', relation) loop
        execute format('update %s set %I = $1::%s where tableoid = $2 and ctid = $3', relation, attribute, kind.name)
        using case
          when kind.name = 'uuid' then gen_random_uuid()::text
          when kind.name in ('json', 'jsonb') then jsonb_build_object('mark', gen_random_uuid())::text
          when kind.category = 'N' then (100000000 + floor(random() * 900000000))::bigint::text
          when kind.category = 'A' then '{' || md5(random()::text) || '}'
          else md5(random()::text)
        end, target.tableoid, target.ctid;
      end loop;
    exception when others then
      null;
    end;
  end if;
  select string_agg(format('%I::text', a.attname), ', ') into key_columns
  from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
  where i.indrelid = relation and i.indisprimary;
  return query execute format(
    'select * from (
       select jsonb_build_array(%1$s), (
         select jsonb_agg(leaf #>> ''{}'') from jsonb_path_query(to_jsonb(%3$I), ''strict $.**'') leaf
         where jsonb_typeof(leaf) in (''string'', ''number'') and leaf #>> ''{}'' <> ''''
       ) as leaves
       from %2$s where %3$I is not null limit 1000
     ) held where leaves is not null',
    key_columns, relation, attribute);
end $$;

do $$
declare
  relation regclass;
begin
  for relation in select * from nuxt_stack_access.tables loop
    execute format(
      'create trigger "0_nuxt_stack_access" after insert or update or delete on %s for each row execute function nuxt_stack_access.record()',
      relation
    );
  end loop;
end $$;
`

const camelCase = (name: string): string =>
  name.replaceAll(/_(?<letter>\w)/gu, (_, letter: string) => letter.toUpperCase())

export async function openJournal(url: string): Promise<Journal> {
  const name = decodeURIComponent(new URL(url).pathname.slice(1))
  if (!TEST_DATABASE.test(name)) {
    throw new Error(
      `the database "${name}" is not a test one: the rights table writes into it, a test one is named …_dev, …_test or …_w<N>`,
    )
  }
  const sql = new Bun.SQL(url, { max: 1, prepare: false })
  await sql.unsafe(INSTALL)

  /* `'table.column'` as a project writes it: `oauth_clients`, `oauthClients` and `"oauthClients"` are one name. */
  async function columnOf(option: string, entry: string): Promise<{ relation: string; attribute: string }> {
    const dot = entry.lastIndexOf('.')
    const [table, column] = [entry.slice(0, dot), entry.slice(dot + 1)]
    const [found]: { relation: string; attribute: string | null }[] = await sql`
      select t.relation::text as relation, a.attname as attribute
      from nuxt_stack_access.tables t
      left join pg_attribute a on a.attrelid = t.relation and a.attnum > 0 and not a.attisdropped
        and lower(translate(a.attname, '_', '')) = lower(translate(${column}, '_"', ''))
      where lower(translate(t.relation::text, '_"', '')) = lower(translate(${table}, '_"', ''))
      order by a.attname`
    if (!found) throw new Error(`${option}: the database has no table ${table}`)
    if (found.attribute === null) throw new Error(`${option}: table ${table} has no column ${column}`)
    return { relation: found.relation, attribute: found.attribute }
  }

  let kept = 0
  const undo = (from: number): Promise<{ table: string; old: Row | null; new: Row | null }[]> =>
    sql`select relation::text as "table", old, new from nuxt_stack_access.undo(${from})`

  return {
    sql,
    async names() {
      const rows: { name: string }[] = await sql`
        select distinct a.attname as name from nuxt_stack_access.tables t join pg_attribute a on a.attrelid = t.relation
        where a.attnum > 0 and not a.attisdropped order by 1`
      return rows.map((row) => camelCase(row.name))
    },
    async missing(values) {
      const rows: { id: string }[] = await sql`select id from nuxt_stack_access.missing(${JSON.stringify(values)}) id`
      return rows.map(({ id }) => id)
    },
    async persons(people, ids) {
      const rows: { id: string }[] = await sql`
        select id from nuxt_stack_access.persons(${JSON.stringify(people)}, ${JSON.stringify(ids)}) id`
      return rows.map(({ id }) => id)
    },
    async holding(ids, values) {
      const rows: { id: string }[] = await sql`
        select id from nuxt_stack_access.differences(${JSON.stringify(ids)}, ${JSON.stringify(values)})
        group by id having max(differing) = 0`
      return rows.map(({ id }) => id)
    },
    async plant(fields, sources, people, others) {
      const linked: Record<string, string>[] = []
      for (const { field, column, link } of sources) {
        const [source, through] = [
          await columnOf(`personal.${field}`, column),
          await columnOf(`personal.${field}`, link),
        ]
        linked.push({ field, link, ...source, owner: through.relation, through: through.attribute })
      }
      return sql`
        select * from nuxt_stack_access.plant(
          ${JSON.stringify(fields)}, ${JSON.stringify(linked)}, ${JSON.stringify(people)}, ${JSON.stringify(others)}
        )`
    },
    async secrets(entries) {
      const columns: SecretColumn[] = []
      for (const entry of entries) {
        const found = await columnOf('secrets', entry)
        const tables: { name: string }[] = await sql`
          select ${found.relation}::regclass::text as name
          union select relid::regclass::text from pg_partition_tree(${found.relation}::regclass)`
        const rows: SecretColumn['rows'] = await sql`
          select keys, leaves as "values" from nuxt_stack_access.held(${found.relation}::regclass, ${found.attribute})`
        columns.push({ name: entry, tables: tables.map((row) => row.name), column: found.attribute, rows })
      }
      return columns
    },
    async keep() {
      const [row]: { id: number }[] = await sql`select coalesce(max(id), 0)::int as id from nuxt_stack_access.changes`
      kept = row!.id
    },
    async take() {
      const rows = await undo(kept)
      return rows.map(({ table, old, new: after }) => ({ table, before: old, after })).toReversed()
    },
    async close() {
      try {
        /* The next run drops the log, and with it the only way back. */
        await undo(0).catch((error: unknown) => {
          throw new Error(
            `the database "${name}" still holds what the rights table has written into it: make it anew — nuxt-stack test:down, then ` +
              `drop database "${name}" with (force) in psql, and the next run of the stand creates and migrates it`,
            { cause: error },
          )
        })
        await sql.unsafe(REMOVE)
      } finally {
        await sql.end()
      }
    },
  }
}
