import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import postgres from 'postgres'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { realtimeSchema } from '../../src/realtime/changes/migrate.ts'
import { createRows, type Rows } from '../../src/test/inspect/live/rows.ts'
import type { Table } from '../../src/test/inspect/live/tables.ts'
import { type Allowance, allowance, until } from '../../src/test/inspect/wait.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'

/* The rows the inspection changes for a moment, over a real Postgres: whatever happens to it, they are what they were. */

setDefaultTimeout(60_000)

const columns = { id: integer().primaryKey(), title: text().notNull() }
const tables = defineTables({
  notes: watch(pgTable('notes', columns), ['id'], () => ['all']),
  frozen: watch(pgTable('frozen', columns), ['id'], () => ['all']),
})
const NOTES: Table = { word: 'notes', address: 'public.notes' }
const FROZEN: Table = { word: 'frozen', address: 'public.frozen' }
const SHOWN = new Set(['one'])

let database: TestDatabase
let client: postgres.Sql
const opened: postgres.Sql[] = []

/** As one worker of a stand has them: connections of its own. */
function worker(): Rows {
  const sql = postgres(database.url, { max: 5, onnotice: () => {} })
  opened.push(sql)
  return createRows(sql)
}
const data = async (name = 'notes'): Promise<string> => {
  const [found] = await client.unsafe<Array<{ rows: string }>>(
    `select coalesce(jsonb_agg(to_jsonb(t) order by id), '[]')::text as rows from ${name} t`,
  )
  return found!.rows
}
const titleOf = async (rows: Rows, table = NOTES): Promise<unknown> =>
  (await rows.find(table, SHOWN)).rows.find(({ id }) => id === '1')?.json.title

/** Shows the first row and keeps it changed until `release`. */
async function hold(rows: Rows) {
  const standing = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<boolean>()
  const shown = rows.inTurn(async () => {
    const { rows: found } = await rows.find(NOTES, SHOWN)
    return rows.show(found[0]!, SHOWN, () => {
      standing.resolve()
      return gate.promise
    })
  })
  await standing.promise
  return { shown, release: () => gate.resolve(true) }
}

beforeAll(async () => {
  database = await openTestDatabase(96)
  client = database.client
})
afterAll(async () => {
  await Promise.all([...opened, client].map((sql) => sql.end({ timeout: 1 })))
})
beforeEach(async () => {
  await client.unsafe(`
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists notes, frozen;
    drop function if exists refuse, chatter;
    create table notes (id int primary key, title text not null);
    create table frozen (id int primary key, title text not null unique);
    insert into notes values (1, 'one'), (2, 'two');
    insert into frozen values (1, 'one');`)
  await realtimeSchema({ tables }).run(client, () => {})
})

/** Somebody stands in the queue for a lock. */
const isQueued = async (): Promise<boolean> =>
  (await client`select from pg_locks where locktype = 'advisory' and not granted`).length > 0

describe('a changed row', () => {
  test('is the former one for another worker: it waits for its turn', async () => {
    const [first, second] = [worker(), worker()]
    const { shown, release } = await hold(first)
    expect(await data()).not.toContain('"one"')

    const read = second.inTurn(() => titleOf(second))
    /* Either it waits, or it has read what stands. */
    await Promise.race([read, until(isQueued, 10_000)])
    release()

    expect(await read).toBe('one')
    expect((await shown).by?.what).toBe('столбец title')
  })

  test('is not changed while another worker has its turn', async () => {
    const [first, second] = [worker(), worker()]
    const taken = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<void>()
    const read = second.inTurn(async () => {
      taken.resolve()
      await gate.promise
      return titleOf(second)
    })
    await taken.promise

    const holding = hold(first)
    /* Either it waits, or the change stands already. */
    await until(async () => (await isQueued()) || !(await data()).includes('"one"'), 10_000)
    gate.resolve()

    expect(await read).toBe('one')
    const { shown, release } = await holding
    release()
    await shown
  })

  test('does not stand while a tab opens a page, and no page is opened while it does: it may be a right of them all', async () => {
    const [first, second, third] = [worker(), worker(), worker()]
    const isOpen = Promise.withResolvers<void>()
    const page = Promise.withResolvers<void>()
    const standing = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<boolean>()
    const visit = second.inPeace(async () => {
      isOpen.resolve()
      await page.promise
      return titleOf(second)
    })
    await isOpen.promise
    const shown = first.inTurn(async () => {
      const { rows: found } = await first.find(NOTES, SHOWN)
      return first.alone(() =>
        first.show(found[0]!, SHOWN, () => {
          standing.resolve()
          return gate.promise
        }),
      )
    })
    await until(async () => (await isQueued()) || !(await data()).includes('"one"'), 10_000)
    page.resolve()
    expect(await visit).toBe('one')

    await standing.promise
    expect(await data()).not.toContain('"one"')
    const next = third.inPeace(() => titleOf(third))
    await Promise.race([next, until(isQueued, 10_000)])
    gate.resolve(true)
    expect(await next).toBe('one')
    await shown
  })

  test('is put back as it stood at the change, not as it was found', async () => {
    const rows = worker()
    await rows.inTurn(async () => {
      const { rows: found } = await rows.find(NOTES, SHOWN)
      /* The project writes on its own meanwhile. */
      await client`update notes set title = 'three' where id = 1`
      await rows.show(
        found.find(({ id }) => id === '1')!,
        SHOWN,
        async () => true,
      )
    })

    expect(await data()).toContain('"three"')
  })

  test('is put back before a failure is told', async () => {
    const before = await data()
    const rows = worker()
    const failed = rows.inTurn(async () => {
      const { rows: found } = await rows.find(NOTES, SHOWN)
      return rows.show(found[0]!, SHOWN, async () => {
        throw new Error('the stand is silent')
      })
    })

    await expect(failed).rejects.toThrow('the stand is silent')
    expect(await data()).toBe(before)
  })

  test('is put back by the time `close` answers, and nothing is changed after it', async () => {
    const before = await data()
    const rows = worker()
    const { shown, release } = await hold(rows)

    await rows.close()
    expect(await data()).toBe(before)

    release()
    await shown
    expect(await data()).toBe(before)
  })

  test('is put back by the database when the inspection is killed, and the next one reads it as it was', async () => {
    /* A trigger of a project that speaks to the client and takes its time: the restore is such a statement. */
    await client.unsafe(`
      create function chatter() returns trigger language plpgsql as $$
      begin
        for i in 1..3 loop raise warning 'note %', i; perform pg_sleep(0.1); end loop;
        return null;
      end $$;
      create trigger chatter after update on notes for each statement execute function chatter();`)
    const before = await data()
    const holder = Bun.spawn(
      ['bun', join(import.meta.dir, 'fixtures/rows-holder.ts'), database.url, NOTES.address, NOTES.word],
      { stdout: 'pipe', stderr: 'inherit' },
    )
    const reader = holder.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('standing')
    expect(await data()).not.toBe(before)
    holder.kill('SIGKILL')
    await holder.exited

    const next = worker()
    expect(await next.inTurn(() => titleOf(next))).toBe('one')
    expect(await data()).toBe(before)
  })

  test('is put back under a deadline for statements of the stand', async () => {
    const { pathname } = new URL(database.url)
    await client.unsafe(`alter database "${pathname.slice(1)}" set statement_timeout = '300ms'`)
    try {
      const before = await data()
      const rows = worker()
      const { shown, release } = await hold(rows)
      /* The deadline is a timer of the database: only real time passes it. */
      await Bun.sleep(600)
      release()

      await shown
      expect(await data()).toBe(before)
    } finally {
      await client.unsafe(`alter database "${pathname.slice(1)}" reset statement_timeout`)
    }
  })

  test('is not touched once the time of the turn is up', async () => {
    const rows = worker()
    const stop = new AbortController()
    let looks = 0
    await rows.inTurn(
      async () => {
        const { rows: found } = await rows.find(NOTES, SHOWN)
        const shown = rows.show(found[0]!, SHOWN, async () => {
          looks += 1
          stop.abort(new Error('time is up'))
          return false
        })
        await expect(shown).rejects.toThrow('time is up')
        await expect(rows.touch([found])).rejects.toThrow('time is up')
      },
      { signal: stop.signal, turn: async (wait) => wait },
    )

    /* The next way of changing the row is not tried. */
    expect(looks).toBe(1)
  })

  test.each<[string, (other: Rows, rows: Rows) => Rows['inPeace'], (rows: Rows, time: Allowance) => Promise<string>]>([
    [
      'another tab of the walk has its turn',
      (_, rows) => (work) => rows.inTurn(work),
      (rows, time) => rows.inTurn(async () => 'done', time),
    ],
    [
      'another worker opens a page',
      (other) => other.inPeace,
      (rows, time) => rows.inTurn(() => rows.alone(async () => 'done'), time),
    ],
  ])('waiting while %s is not the time of a page', async (_, holderOf, take) => {
    const rows = worker()
    const isHeld = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<void>()
    const occupy = holderOf(worker(), rows)
    const held = occupy(async () => {
      isHeld.resolve()
      await gate.promise
    })
    await isHeld.promise
    const time = allowance(2_000, Date.now() + 30_000)
    const taken = time.within(take(rows, time))
    /* The real clock: the deadline is a timer, and what it waits for is a database. */
    await Bun.sleep(3_000)
    gate.resolve()

    expect(await taken).toBe('done')
    await held
  })

  test('is not made where it could not be undone', async () => {
    await client.unsafe(`
      create function refuse() returns trigger language plpgsql as $$ begin raise exception 'for good'; end $$;
      create trigger refuse before insert on frozen for each row execute function refuse();`)
    const before = await data('frozen')
    const rows = worker()
    const seen: string[] = []
    await rows.inTurn(async () => {
      const { rows: found } = await rows.find(FROZEN, SHOWN)
      await rows.show(found[0]!, SHOWN, async () => {
        seen.push(await data('frozen'))
        return false
      })
    })

    expect(seen.length).toBeGreaterThan(0)
    expect(seen).not.toContain('[]')
    expect(await data('frozen')).toBe(before)
  })
})
