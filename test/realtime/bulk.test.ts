import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { bigint, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { spareIdOf } from '../../src/realtime/changes/bulk.ts'
import {
  type Changes,
  type ChangesMessage,
  createChanges,
  defineTables,
  watch,
} from '../../src/realtime/changes/index.ts'
import { type Fate, type LogRow, mergeChanges, type Reason } from '../../src/realtime/changes/merge.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import type { Tables } from '../../src/realtime/changes/tables.ts'
import type { Circle } from '../../src/realtime/protocol.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'

/* Ten thousand rows of an import and the forty people they concern: what the triggers write, what a pass says, and at what pace. */

setDefaultTimeout(60_000)

const claims = pgTable('bulk_claims', {
  id: integer('id').primaryKey(),
  partnerId: integer('partner_id').notNull(),
  title: text('title').notNull().default(''),
})
const notes = pgTable('bulk_notes', { id: uuid('id').primaryKey(), title: text('title').notNull().default('') })
const people = pgTable('bulk_people', { id: bigint('id', { mode: 'bigint' }).primaryKey(), name: text('name') })

const tables = defineTables({
  claims: watch(claims, ['id', 'partnerId'], ({ id, partnerId }) => [
    `item/claims/${id}`,
    `group/partner-${partnerId}`,
  ]),
  notes: watch(notes, ['id'], ({ id }) => [`item/notes/${id}`]),
  people: watch(people, ['id'], ({ id }) => [`user/${id}`]),
})

let database: TestDatabase
let client: postgres.Sql
beforeAll(async () => {
  database = await openTestDatabase(180)
  client = database.client
})
afterAll(() => client.end())
beforeEach(async () => {
  await client.unsafe(`
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists bulk_claims, bulk_notes, bulk_people;
    create table bulk_claims (id int primary key, partner_id int not null, title text not null default '');
    create table bulk_notes (id uuid primary key, title text not null default '');
    create table bulk_people (id bigint primary key, name text);`)
  await realtimeSchema({ tables }).run(client, () => {})
})

async function told(): Promise<LogRow[]> {
  const lines = await client<Array<{ tab: string; rows: Record<string, unknown>[] | null }>>`
    with gone as (delete from nuxt_stack_realtime.log returning *) select tab, rows from gone order by tx`
  return lines.map(({ tab, rows }) => [tab, rows])
}
const fill = (count: number, partners: number) =>
  client`insert into bulk_claims (id, partner_id) select i, i % ${partners} from generate_series(1, ${count}) i`

describe('what a statement writes', () => {
  test('ten thousand rows of forty partners are forty values without an id; both sides of those that move', async () => {
    await fill(10_000, 40)
    await client`update bulk_claims set title = 'x'`
    await client`update bulk_claims set partner_id = 77 where partner_id < 2`
    await client`delete from bulk_claims where partner_id = 77`
    const [inserted, updated, moved, deleted] = (await told()).map(([, rows]) =>
      rows!.map((row) => Object.entries(row).join()).toSorted(),
    )
    const all = Array.from({ length: 40 }, (_, partner) => `partnerId,${String(partner)}`).toSorted()
    expect([inserted, updated]).toEqual([all, all])
    expect(moved).toEqual(['partnerId,0', 'partnerId,1', 'partnerId,77'])
    expect(deleted).toEqual(['partnerId,77'])
  })

  test('ten thousand rewritten and three changed are three rows by their ids; three hundred changed, their partners alone', async () => {
    await fill(10_000, 5000)
    await told()
    await client`update bulk_claims set title = case when id <= 3 then 'new' else title end`
    await client`update bulk_claims set title = case when id <= 300 then 'newer' else title end`
    const [few, many] = await told()
    expect(few![1]!.map(({ id }) => String(id)).toSorted()).toEqual(['1', '2', '3'])
    expect(many![1]).toHaveLength(300)
    expect(many![1]![0]).not.toHaveProperty('id')
  })

  test('two thousand partners are named, one more is not; that is told apart from "any row"', async () => {
    await fill(6000, 2000)
    await client`truncate bulk_claims`
    await fill(6000, 2001)
    expect((await told()).map(([, rows]) => rows?.length ?? null)).toEqual([2000, null, 0])
  })

  test('a circle that is the id itself: of a record none is named, of a person each is, to the bound', async () => {
    await client`insert into bulk_notes (id) select gen_random_uuid() from generate_series(1, 10000)`
    await client`insert into bulk_people (id) select i from generate_series(1, 1500) i`
    await client`update bulk_people set name = 'x' where id <= 900`
    await client`insert into bulk_people (id) select i from generate_series(2001, 4001) i`
    const [note, inserted, updated, over] = await told()
    expect(note).toEqual(['notes', [{}]])
    expect([inserted, updated, over].map((line) => line![1]?.length)).toEqual([1500, 900, 0])
    expect(inserted![1]![0]).toHaveProperty('id')
  })
})

describe('what a pass says', () => {
  const reasons: [string, Reason][] = []
  const say = (list: Tables, lines: LogRow[]): ChangesMessage[] => {
    reasons.length = 0
    return mergeChanges(
      list,
      lines,
      (name, reason) => reasons.push([name, reason]),
      () => {},
    )
  }
  const partners = (count: number, from = 0) => Array.from({ length: count }, (_, at) => ({ partnerId: from + at }))

  test('a bulk goes to its groups and to whoever has a record open, without ids', () => {
    expect(say(tables, [['claims', partners(3)]])).toEqual([
      { to: ['item/claims/*', 'group/partner-0', 'group/partner-1', 'group/partner-2'], frame: { t: 'claims' } },
    ])
    expect(say(tables, [['notes', [{}]]])).toEqual([{ to: ['item/notes/*'], frame: { t: 'notes' } }])
  })

  test('a loop of small statements comes to the same; what is beside a bulk keeps no ids either', () => {
    const loop = Array.from({ length: 500 }, (_, id): LogRow => ['claims', [{ id, partnerId: id % 2 }]])
    const [only, ...rest] = say(tables, loop)
    expect(rest).toEqual([])
    expect(only).toEqual({ to: ['item/claims/*', 'group/partner-0', 'group/partner-1'], frame: { t: 'claims' } })

    const mixed = say(tables, [
      ['claims', [{ id: 9, partnerId: 1 }]],
      ['claims', partners(2)],
      ['claims', [{ id: 8, partnerId: 1 }]],
    ])
    expect(mixed.find(({ to }) => to.includes('group/partner-1'))?.frame).toEqual({ t: 'claims' })
    expect(mixed.find(({ to }) => to.includes('item/claims/9'))?.frame).toEqual({ t: 'claims', d: { ids: ['9'] } })
  })

  test('over the bound the table with the most circles goes to everybody, the ordinary change beside it does not', () => {
    const lines: LogRow[] = [
      ['claims', partners(1999)],
      ['people', [{ id: '7' }, { id: '8' }]],
    ]
    expect(say(tables, lines)).toEqual([
      { to: ['user/7'], frame: { t: 'people', d: { ids: ['7'] } } },
      { to: ['user/8'], frame: { t: 'people', d: { ids: ['8'] } } },
      { to: ['all'], frame: { t: 'claims' } },
    ])
    expect(reasons).toEqual([['claims', 'many']])
  })

  test('everybody, and the reason: too many, any row, a column of another version', () => {
    const everybody: ChangesMessage[] = [{ to: ['all'], frame: { t: 'claims' } }]
    const cases: [LogRow, Reason][] = [
      [['claims', []], 'many'],
      [['claims', null], 'any'],
      [['claims', [{ id: 1 }]], 'column'],
    ]
    for (const [line, reason] of cases) {
      expect(say(tables, [line])).toEqual(everybody)
      expect(reasons).toEqual([['claims', reason]])
    }
  })
})

describe('what is only the id is found by asking', () => {
  type Row = { id: number; partnerId: number }
  const spare = (circlesOf: (row: Row) => Circle[]) => spareIdOf(watch(claims, ['id', 'partnerId'], circlesOf))
  const bulk = (circlesOf: (row: Row) => Circle[]) =>
    mergeChanges(
      { claims: watch(claims, ['id', 'partnerId'], circlesOf) },
      [['claims', [{ partnerId: 5 }]]],
      () => {},
      () => {},
    )[0]!.to

  test.each<[what: string, circlesOf: (row: Row) => Circle[], isSpare: boolean]>([
    ['a record', ({ id }) => [`item/claims/${id}`], true],
    ['a record of another kind with the partner in it', ({ id, partnerId }) => [`item/of/${partnerId}/${id}`], true],
    ['nothing of it', ({ partnerId }) => [`group/${partnerId}`], true],
    ['a person', ({ id }) => [`user/${id}`], false],
    ['a part of a name', ({ id }) => [`item/claims/${id}-draft`], false],
    ['one of four groups', ({ id }) => [`group/shard-${id % 4}`], false],
    ['a condition', ({ id }) => (id > 1_500_000_000 ? ['group/new'] : []), false],
    [
      'a function that throws',
      () => {
        throw new Error('no')
      },
      false,
    ],
  ])('%s', (_what, circlesOf, isSpare) => {
    expect(spare(circlesOf)).toBe(isSpare ? 'id' : undefined)
    /* Misjudged by the migrator, or written by a trigger of another version: nobody is left out. */
    expect(bulk(circlesOf).includes('all')).toBe(!isSpare)
  })

  test('a circle the made-up row does not show', () => {
    const circlesOf = ({ id, partnerId }: Row): Circle[] => [partnerId === 5 ? `user/${id}` : `group/${partnerId}`]
    expect(spare(circlesOf)).toBe('id')
    expect(bulk(circlesOf)).toEqual(['all'])
  })
})

describe('the pace', () => {
  const pods: { changes: Changes; client: postgres.Sql }[] = []
  afterEach(async () => {
    await Promise.all(pods.splice(0).map(({ changes, client: own }) => changes.stop().then(() => own.end())))
  })
  function pod(publish: (messages: readonly ChangesMessage[]) => Promise<readonly Fate[]>): void {
    const own = postgres(database.url, { max: 3, prepare: false, onnotice: () => {} })
    const changes = createChanges<Tables>({ tables, db: drizzle({ client: own }), publish })
    pods.push({ changes, client: own })
    changes.start()
  }
  const heard: { at: number; message: ChangesMessage }[] = []
  const take = async (messages: readonly ChangesMessage[]): Promise<Fate[]> => {
    for (const { to, frame } of messages) heard.push({ at: performance.now(), message: { to, frame } })
    return messages.map(() => 'told')
  }
  const hears = (what: string, isIt: (message: ChangesMessage) => boolean) =>
    until(what, async () => heard.find(({ message }) => isIt(message)))
  beforeEach(() => void (heard.length = 0))

  test('a bulk passes at once and so does what comes after it; one bulk after another stays within the share of a portal', async () => {
    pod(take)
    await Bun.sleep(300)
    await fill(6000, 1950)
    await hears('the bulk', ({ to }) => to.length > 1900)
    let from = performance.now()
    await client`insert into bulk_people (id) values (7)`
    expect((await hears('a person', ({ to }) => to.includes('user/7'))).at - from).toBeLessThan(700)

    from = performance.now()
    const over = new AbortController()
    const flood = (async () => {
      while (!over.signal.aborted) await client`update bulk_claims set title = title || 'x'`
    })()
    await Bun.sleep(8000)
    over.abort()
    await flood
    const circles = heard.filter(({ at }) => at > from).reduce((sum, { message }) => sum + message.to.length, 0)
    const seconds = (performance.now() - from) / 1000
    /* A thousand a second, and five thousand at once, half of which are gone. */
    expect(circles).toBeLessThan(1000 * seconds + 2500)
    expect(circles).toBeGreaterThan(4000)
    await client`insert into bulk_people (id) values (8)`
    from = performance.now()
    expect((await hears('another', ({ to }) => to.includes('user/8'))).at - from).toBeLessThan(4000)
  })

  test('no room at the gate: the ordinary changes are told by themselves, the bulk to everybody', async () => {
    let refused = 0
    pod(async (messages) => {
      const isFull = ({ to }: ChangesMessage): boolean => to.length > 100
      refused += messages.filter(isFull).length
      await take(messages.filter((message) => !isFull(message)))
      return messages.map((message) => (isFull(message) ? 'full' : 'told'))
    })
    await client.begin(async (tx) => {
      await tx`insert into bulk_claims (id, partner_id) select i, i from generate_series(1, 1000) i`
      await tx`insert into bulk_people (id) values (7)`
    })
    await hears('the bulk', ({ frame }) => frame.t === 'claims')
    expect(refused).toBe(1)
    expect(heard.map(({ message }) => message)).toEqual([
      { to: ['user/7'], frame: { t: 'people', d: { ids: ['7'], at: expect.any(String) } } },
      { to: ['all'], frame: { t: 'claims' } },
    ])
  })

  test('a loop of five thousand commits behind a silent gate is one mark of its groups, not of everybody', async () => {
    let isDown = true
    pod((messages) => (isDown ? Promise.reject(new Error('503')) : take(messages)))
    await client.unsafe(`do $$ begin for i in 1..5000 loop
      insert into bulk_claims (id, partner_id) values (i, i % 3); commit; end loop; end $$`)
    isDown = false
    await hears('the loop', ({ frame }) => frame.t === 'claims')
    expect(heard).toHaveLength(1)
    expect(heard[0]!.message.frame).toEqual({ t: 'claims', d: { at: expect.stringMatching(/:<\d+$/u) } })
    expect(heard[0]!.message.to.toSorted()).toEqual([
      'group/partner-0',
      'group/partner-1',
      'group/partner-2',
      'item/claims/*',
    ])
  })
})
