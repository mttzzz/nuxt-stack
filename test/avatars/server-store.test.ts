import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, setSystemTime, test } from 'bun:test'

import { eq, sql } from 'drizzle-orm'
import { drizzle as bunDrizzle } from 'drizzle-orm/bun-sql'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { defineAvatars } from '../../src/avatars/index.ts'
import { avatarsSchema } from '../../src/avatars/migrate.ts'
import { createReads } from '../../src/avatars/reads.ts'
import { createStore } from '../../src/avatars/store.ts'
import { avatarAddress, hashOf } from '../../src/avatars/types.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { png } from './server-pictures.ts'

/* What the project's own code calls, and the reads the routes are made of, over a real Postgres. */

setDefaultTimeout(60_000)

const people = pgTable('people', { id: text('id').primaryKey(), image: text('image') })

/* Every statement sent, for the reads that must be few. */
let queries = 0
let told: string[] = []
let database: TestDatabase
let pool: postgres.Sql
let db: ReturnType<typeof drizzle>

const avatarsOver = (on: ReturnType<typeof drizzle>) =>
  defineAvatars({
    db: on,
    save: (tx, owner, image) => tx.update(people).set({ image }).where(eq(people.id, owner)),
    isPublic: (owner) => owner.startsWith('salon:'),
    changed: (owner) => {
      told.push(owner)
    },
  })

let avatars: ReturnType<typeof avatarsOver>

const pictures = new Map<number, Buffer>()
/** A picture of its own for every number. */
function picture(number: number): Buffer {
  const made =
    pictures.get(number) ??
    png({ width: 40, height: 40, pixel: () => [(number * 67) % 256, (number * 29) % 256, (number * 131) % 256, 255] })
  pictures.set(number, made)
  return made
}

beforeAll(async () => {
  database = await openTestDatabase(141)
  await database.client`drop schema if exists nuxt_stack_avatars cascade`
  await database.client`drop table if exists people`
  await database.client`create table people (id text primary key, image text)`
  await avatarsSchema().run(database.client, () => {})
  pool = postgres(database.url, {
    max: 10,
    prepare: false,
    onnotice: () => {},
    debug: () => {
      queries += 1
    },
  })
  db = drizzle({ client: pool })
  avatars = avatarsOver(db)
})

afterAll(async () => {
  setSystemTime()
  await Promise.all([pool.end(), database.client.end()])
})

beforeEach(async () => {
  await database.client`truncate nuxt_stack_avatars.owners, nuxt_stack_avatars.images, people`
  told = []
})

const addPeople = (...ids: string[]) => db.insert(people).values(ids.map((id) => ({ id })))

const put = (owner: string, number: number, chosen?: boolean) =>
  db.transaction((tx) => avatars.put(tx, owner, picture(number), { chosen }))

const remove = (owner: string) => db.transaction((tx) => avatars.remove(tx, owner))

const columnOf = async (owner: string): Promise<string | null | undefined> => {
  const [row] = await db.select().from(people).where(eq(people.id, owner))
  return row?.image
}

/** Every picture kept, and whether it waits for the clean-up. */
const images = async (): Promise<{ hash: string; dropped: boolean }[]> => [
  ...(await database.client<{ hash: string; dropped: boolean }[]>`
    select hash, dropped_at is not null as dropped from nuxt_stack_avatars.images order by hash`),
]

const owners = async (): Promise<string[]> => {
  const rows = await database.client<{ line: string }[]>`
    select owner || ' ' || case when hash is null then 'none' else 'picture' end || case when chosen then ' chosen' else '' end as line
    from nuxt_stack_avatars.owners order by owner`
  return rows.map(({ line }) => line)
}

/** What must hold after any order of writes: a picture waits for the clean-up exactly when nobody has it, and the project's column says
 *  what the owner has. */
async function disagreements(): Promise<string[]> {
  const rows = await database.client<{ line: string }[]>`
    select 'had but dropped' as line from nuxt_stack_avatars.images i
      where dropped_at is not null and exists (select from nuxt_stack_avatars.owners o where o.hash = i.hash)
    union all select 'nobody’s and not dropped' from nuxt_stack_avatars.images i
      where dropped_at is null and not exists (select from nuxt_stack_avatars.owners o where o.hash = i.hash)
    union all select 'column of ' || o.owner from nuxt_stack_avatars.owners o join people p on p.id = o.owner
      where p.image is distinct from '/api/avatars/' || o.hash || '.webp'`
  return rows.map(({ line }) => line)
}

/** A picture left a day ago and more. */
const age = () =>
  database.client`update nuxt_stack_avatars.images set dropped_at = dropped_at - interval '25 hours' where dropped_at is not null`

describe('the migrator step', () => {
  test('installs once, and the pods’ role gets rows only', async () => {
    const role = 'avatars_app_141'
    const [found] = await database.client`select 1 from pg_roles where rolname = ${role}`
    if (!found) await database.client`create role ${database.client(role)}`

    await avatarsSchema({ appRole: role }).run(database.client, () => {})
    const logged: string[] = []
    await avatarsSchema({ appRole: role }).run(database.client, (line) => logged.push(line))

    const [rights] = await database.client`
      select has_table_privilege(${role}, 'nuxt_stack_avatars.images', 'insert') as rows,
        has_table_privilege(${role}, 'nuxt_stack_avatars.owners', 'truncate') as truncate,
        has_schema_privilege(${role}, 'nuxt_stack_avatars', 'create') as create`
    expect([logged, rights]).toEqual([[], { rows: true, truncate: false, create: false }])
  })
})

describe('the writes', () => {
  test('one picture is one row however many have it, and the column holds its address', async () => {
    await addPeople('anna', 'boris')

    const first = await put('anna', 1)
    await put('boris', 1)

    expect(first?.image).toBe(avatarAddress(hashOf(first?.image)!))
    expect([await columnOf('anna'), await columnOf('boris')]).toEqual([first!.image, first!.image])
    expect(await images()).toEqual([{ hash: hashOf(first!.image)!, dropped: false }])

    await put('anna', 2)
    expect((await images()).map(({ dropped }) => dropped)).toEqual([false, false])
    await put('boris', 2)
    expect((await images()).filter(({ dropped }) => dropped).map(({ hash }) => hash)).toEqual([hashOf(first!.image)!])
    expect(await disagreements()).toEqual([])
  })

  test('an import never replaces what the person has chosen or taken away', async () => {
    await addPeople('anna', 'boris', 'vera')

    await put('anna', 1)
    const newer = await put('anna', 2)
    expect(newer).toBeDefined()

    const moved = await put('boris', 3, true)
    expect(await put('boris', 4)).toBeUndefined()
    expect(await put('boris', 4, true)).toBeUndefined()

    await remove('vera')
    expect(await put('vera', 5)).toBeUndefined()
    expect(await put('vera', 5, true)).toBeUndefined()

    expect([await columnOf('boris'), await columnOf('vera')]).toEqual([moved!.image, null])
    expect(await owners()).toEqual(['anna picture', 'boris picture chosen', 'vera none chosen'])
  })

  test('no picture in the other system any more: the imported one goes, the person’s own word stays', async () => {
    await addPeople('anna', 'boris', 'vera', 'gleb')
    const none = (owner: string) => db.transaction((tx) => avatars.put(tx, owner, null))
    const imported = (await put('anna', 1))!.image!
    const own = (await put('boris', 2, true))!.image
    await remove('vera')

    expect(await none('anna')).toEqual({ image: null })
    expect([await none('boris'), await none('vera')]).toEqual([undefined, undefined])
    expect([await columnOf('anna'), await columnOf('boris'), await columnOf('vera')]).toEqual([null, own, null])
    expect(await owners()).toEqual(['boris picture chosen', 'vera none chosen'])
    /* Open tabs still ask for it: a day, as for a replaced one. */
    expect((await images()).filter(({ dropped }) => dropped).map(({ hash }) => hash)).toEqual([hashOf(imported)!])

    /* Nobody's: asked, and nothing written, not even the project's own column. */
    await db.update(people).set({ image: 'https://example.com/old.jpg' }).where(eq(people.id, 'gleb'))
    expect(await none('gleb')).toEqual({ image: null })
    expect(await columnOf('gleb')).toBe('https://example.com/old.jpg')

    /* It comes back there: it is imported as the first time. */
    expect(await put('anna', 1)).toEqual({ image: imported })
    expect(await owners()).toContain('anna picture')
    expect(await disagreements()).toEqual([])
  })

  test('the same bytes again are one read and write nothing, until the picture is really gone', async () => {
    await addPeople('anna', 'boris')
    let saves = 0
    const counting = createStore({
      db,
      save: async (tx, owner, image) => {
        saves += 1
        await tx.update(people).set({ image }).where(eq(people.id, owner))
      },
      changed: (owner) => {
        told.push(owner)
      },
    })
    /** The answer, and the statements and saves it took inside the caller's transaction. */
    const again = (owner: string, bytes: Uint8Array, chosen?: boolean) =>
      db.transaction(async (tx) => {
        const before = [queries, saves] as const
        const answer = await counting.put(tx, owner, bytes, { chosen })
        return { image: answer?.image, queries: queries - before[0], saves: saves - before[1] }
      })

    const first = (await again('anna', picture(1))).image
    /* The project's column is the project's: `put` does not read it. */
    await db.update(people).set({ image: null })
    expect(await again('anna', picture(1))).toEqual({ image: first, queries: 1, saves: 0 })
    expect([await columnOf('anna'), told]).toEqual([null, []])

    /* Bytes that are no picture, recorded as the source: an answer proves that nothing is decoded. */
    const garbage = Buffer.from('not a picture')
    const source = new Bun.CryptoHasher('sha256').update(garbage).digest('hex')
    await database.client`update nuxt_stack_avatars.owners set source = ${source}`
    expect((await again('anna', garbage)).image).toBe(first)

    /* Other bytes are written; so is the word that they are the person's own. */
    expect((await again('anna', picture(2))).saves).toBe(1)
    expect((await again('anna', picture(2), true)).saves).toBe(1)
    expect(await owners()).toEqual(['anna picture chosen'])
    expect((await again('anna', picture(2), true)).saves).toBe(0)

    /* It moves with the picture. */
    const moving = (await again('anna', picture(2))).image
    await counting.move('anna', 'boris')
    expect(await again('boris', picture(2))).toEqual({ image: moving, queries: 1, saves: 0 })

    /* Forgotten, it is written again; taken away or replaced by the person, it stays so. */
    await counting.forget('boris')
    expect((await again('boris', picture(2))).saves).toBe(1)
    await counting.choose('boris', picture(3))
    expect((await again('boris', picture(2))).image).toBeUndefined()
    await remove('boris')
    expect((await again('boris', picture(2))).image).toBeUndefined()
    expect(await columnOf('boris')).toBeNull()
  })

  test('an import that races the person’s choice loses, whichever comes first', async () => {
    const ids = Array.from({ length: 12 }, (_, index) => `p${String(index)}`)
    await addPeople('like', ...ids.flatMap((id) => [id, `q${id}`]))

    await Promise.all(ids.flatMap((id) => [put(id, 1), remove(id), put(`q${id}`, 1), put(`q${id}`, 2, true)]))

    const chosen = (await put('like', 2))!.image
    for (const id of ids) expect([await columnOf(id), await columnOf(`q${id}`)]).toEqual([null, chosen])
    expect(await disagreements()).toEqual([])
  })

  test('a transaction of the project that holds the owner’s row is never ended by a write of the package’s own', async () => {
    await addPeople('anna', 'boris')
    const theirs = (await put('boris', 1, true))!.image
    const lockTaken = Promise.withResolvers<void>()
    const waitsForLock = () =>
      until('the project’s transaction waiting for the lock', async () => {
        const [row] = await database.client`
          select 1 from pg_stat_activity where datname = current_database() and wait_event = 'advisory'`
        return row ? true : undefined
      })
    let isFirst = true
    /* A write of the package's own, the lock taken, that reaches the row only once the other transaction waits for that lock: the circle. */
    const own = defineAvatars({
      db,
      save: async (tx, owner, image) => {
        if (owner === 'anna' && isFirst) {
          isFirst = false
          lockTaken.resolve()
          await waitsForLock()
        }
        await tx.update(people).set({ image }).where(eq(people.id, owner))
      },
    })
    const rowHeld = Promise.withResolvers<void>()
    const project = db.transaction(async (tx) => {
      await tx.update(people).set({ image: null }).where(eq(people.id, 'anna'))
      rowHeld.resolve()
      await lockTaken.promise
      return avatars.put(tx, 'anna', picture(2))
    })
    await rowHeld.promise

    const [put2] = await Promise.all([project, own.move('boris', 'anna')])

    expect(put2).toBeDefined()
    expect([await columnOf('anna'), await owners()]).toEqual([theirs, ['anna picture chosen']])
  })

  test('nor when it takes the lock first and the row after', async () => {
    await addPeople('anna', 'boris')
    const theirs = (await put('boris', 1, true))!.image
    let moved: Promise<void> | undefined

    await db.transaction(async (tx) => {
      await avatars.put(tx, 'anna', picture(2))
      moved = avatars.move('boris', 'anna')
      await until('the package’s own write waiting for the lock', async () => {
        const [row] = await database.client`
          select 1 from pg_stat_activity where datname = current_database() and wait_event = 'advisory'`
        return row ? true : undefined
      })
      await tx.update(people).set({ image: null }).where(eq(people.id, 'anna'))
    })
    await moved

    expect([await columnOf('anna'), await owners()]).toEqual([theirs, ['anna picture chosen']])
  })

  test('two who leave the same picture at once leave it for the clean-up', async () => {
    await addPeople('anna', 'boris')

    for (let round = 0; round < 15; round += 1) {
      await database.client`truncate nuxt_stack_avatars.owners, nuxt_stack_avatars.images`
      await put('anna', 1)
      await put('boris', 1)

      await Promise.all([remove('anna'), remove('boris')])

      expect(await images()).toMatchObject([{ dropped: true }])
    }
  })

  test('a picture left stays a day and goes with the next write, unless it has been taken again', async () => {
    await addPeople('anna', 'boris', 'vera')
    const left = await put('anna', 1)
    await remove('anna')

    await put('boris', 2)
    expect((await images()).filter(({ dropped }) => dropped)).toHaveLength(1)
    expect(await images()).toHaveLength(2)

    await age()
    await put('vera', 3)
    expect((await images()).map(({ hash }) => hash)).not.toContain(hashOf(left!.image))
    expect(await images()).toHaveLength(2)
  })

  test('the clean-up of a picture and a write that takes it again never lose it', async () => {
    const ids = Array.from({ length: 8 }, (_, index) => `p${String(index)}`)
    await addPeople('old', 'other', ...ids)

    for (const id of ids) {
      await database.client`truncate nuxt_stack_avatars.owners, nuxt_stack_avatars.images`
      const image = (await put('old', 1))!.image
      await database.client`delete from nuxt_stack_avatars.owners`
      await database.client`update nuxt_stack_avatars.images set dropped_at = now() - interval '2 days'`

      await Promise.all([put(id, 1), put('other', 2)])

      expect(await columnOf(id)).toBe(image)
      expect((await images()).map(({ hash }) => hash)).toContain(hashOf(image)!)
    }
  })

  test('a deleted person’s copies go at once, a picture somebody else has stays', async () => {
    await addPeople('anna', 'boris')
    await put('anna', 1)
    await put('boris', 1)

    await avatars.forget('anna')
    expect(await images()).toHaveLength(1)
    await db.transaction(async (tx) => {
      await avatars.forget('boris', tx)
      await tx.delete(people).where(eq(people.id, 'boris'))
    })
    expect([await images(), await owners()]).toEqual([[], []])
    /* Of the two, only the one the package committed itself. */
    expect(told).toEqual(['anna'])
  })

  test('two logins of one person: their own choice wins, of two the later one', async () => {
    await addPeople('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h')
    const at = async (from: string, to: string) => {
      await avatars.move(from, to)
      return [await columnOf(from), await columnOf(to)]
    }

    /* A choice beats an import of the other login, either way round. */
    const chosen = (await put('a', 1, true))!.image
    await put('b', 2)
    expect(await at('a', 'b')).toEqual([null, chosen])
    const kept = (await put('c', 3, true))!.image
    await put('d', 4)
    expect(await at('d', 'c')).toEqual([null, kept])

    /* Of two choices the later: a removal is one. */
    await put('e', 5, true)
    await remove('f')
    expect(await at('f', 'e')).toEqual([null, null])
    await remove('g')
    const later = (await put('h', 6, true))!.image
    expect(await at('h', 'g')).toEqual([null, later])

    expect(await owners()).toEqual(['b picture chosen', 'c picture chosen', 'e none chosen', 'g picture chosen'])
    expect(await disagreements()).toEqual([])
    expect(told).toEqual(['a', 'b', 'd', 'c', 'f', 'e', 'h', 'g'])
  })

  test('a word moved keeps the time it was said at: a later one of a third login still wins', async () => {
    await addPeople('a', 'b', 'c')
    await put('a', 1, true)
    const latest = (await put('c', 2, true))!.image
    await avatars.move('a', 'b')
    await avatars.move('c', 'b')
    expect([await columnOf('b'), await owners()]).toEqual([latest, ['b picture chosen']])
    expect(await disagreements()).toEqual([])
  })

  test('moving a login onto itself, from one without a picture, or with a deleted one', async () => {
    await addPeople('anna', 'new')
    const image = (await put('anna', 1))!.image

    await avatars.move('anna', 'anna')
    await avatars.move('nobody', 'anna')
    expect([await columnOf('anna'), await owners()]).toEqual([image, ['anna picture']])

    /* The login left behind is deleted by the merge before the picture moves. */
    await db.delete(people).where(eq(people.id, 'anna'))
    await avatars.move('anna', 'new')
    expect([await columnOf('new'), await owners()]).toEqual([image, ['new picture']])

    await expect(avatars.move('new', 'nobody')).rejects.toMatchObject({ status: 404 })
    expect(await owners()).toEqual(['new picture'])
  })

  test('a save that throws or writes no row leaves nothing, and the caller’s transaction goes on', async () => {
    const failing = defineAvatars({
      db,
      save: () => {
        throw new Error('the column refused')
      },
    })
    const returning = defineAvatars({
      db,
      save: (tx, owner, image) => tx.update(people).set({ image }).where(eq(people.id, owner)).returning(),
    })

    await db.transaction(async (tx) => {
      await tx.insert(people).values({ id: 'kept' })
      await expect(failing.put(tx, 'kept', picture(1))).rejects.toThrow('the column refused')
      await expect(avatars.put(tx, 'ghost', picture(2))).rejects.toMatchObject({ status: 404 })
      await expect(returning.put(tx, 'ghost', picture(3))).rejects.toMatchObject({ status: 404 })
      await expect(avatars.remove(tx, 'ghost')).rejects.toMatchObject({ status: 404 })
    })

    expect([await columnOf('kept'), await images(), await owners()]).toEqual([null, [], []])
  })

  test('many writes at once leave the tables and the column agreeing', async () => {
    const ids = ['p0', 'p1', 'p2', 'p3', 'p4']
    await addPeople(...ids)
    let seed = 7
    const pick = (length: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return Math.floor(seed / 65_536) % length
    }
    const write = (): Promise<unknown> => {
      const owner = ids[pick(ids.length)]!
      const other = ids[pick(ids.length)]!
      const number = pick(3)
      return [
        () => put(owner, number),
        () => put(owner, number, true),
        () => remove(owner),
        () => avatars.move(owner, other),
        () =>
          db.transaction(async (tx) => {
            await avatars.forget(owner, tx)
            await tx.update(people).set({ image: null }).where(eq(people.id, owner))
          }),
      ][pick(5)]!()
    }

    for (let round = 0; round < 6; round += 1) {
      await Promise.all(Array.from({ length: 25 }, write))
      expect(await disagreements()).toEqual([])
    }
  })

  test('a live signal that fails does not fail the write', async () => {
    await addPeople('anna')
    const deaf = defineAvatars({
      db,
      save: () => {},
      changed: () => {
        throw new Error('nobody listens')
      },
    })
    await put('anna', 1)

    await expect(deaf.forget('anna')).resolves.toBeUndefined()
    expect(await owners()).toEqual([])
  })

  test('a failed query is refused without its values', async () => {
    const broken = defineAvatars({
      db,
      save: (tx) => tx.execute(sql`select ${'words-of-a-person'} from nowhere_at_all`),
    })

    const error = await db
      .transaction((tx) => broken.put(tx, 'anna', picture(1)))
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      )

    expect(error?.message).toBe('avatars: запрос к базе не выполнен (42P01)')
    expect(Bun.inspect(error)).not.toMatch(/words-of-a-person|RIFF|WEBP/u)
  })

  test('over Bun.SQL it is the same, a missing row included', async () => {
    const client = new Bun.SQL(database.url)
    const own = bunDrizzle({ client })
    const over = defineAvatars({
      db: own,
      save: (tx, owner, image) => tx.update(people).set({ image }).where(eq(people.id, owner)),
    })
    try {
      await addPeople('anna')
      const saved = await own.transaction((tx) => over.put(tx, 'anna', picture(1)))
      await expect(own.transaction((tx) => over.put(tx, 'ghost', picture(2)))).rejects.toMatchObject({ status: 404 })

      const copy = await createReads(own)(hashOf(saved!.image)!, false)
      expect(Buffer.from(copy!.bytes).subarray(0, 4).toString()).toBe('RIFF')
      expect([await columnOf('anna'), await owners()]).toEqual([saved!.image, ['anna picture']])
    } finally {
      await client.close()
    }
  })
})

describe('the reads', () => {
  const counted = async <Result>(work: () => Promise<Result>): Promise<[Result, number]> => {
    const before = queries
    const result = await work()
    return [result, queries - before]
  }

  test('copies asked for together are one query, the kept ones none, and the mark of a public one is asked again', async () => {
    const ids = Array.from({ length: 50 }, (_, index) => `salon:${String(index)}`)
    const save = defineAvatars({ db, save: () => {}, isPublic: () => true })
    const hashes: string[] = []
    for (const [index, id] of ids.entries()) {
      const saved = await db.transaction((tx) => save.put(tx, id, picture(index)))
      hashes.push(hashOf(saved!.image)!)
    }
    const read = createReads(db)

    const [copies, together] = await counted(() => Promise.all(hashes.map((hash) => read(hash, true))))
    const [, kept] = await counted(() => Promise.all(hashes.map((hash) => read(hash, true))))
    const [, one] = await counted(() => Promise.all(Array.from({ length: 20 }, () => read(hashes[0]!, false))))

    expect([together, kept, one]).toEqual([1, 0, 1])
    expect(copies.map((copy) => copy?.isPublic)).toEqual(hashes.map(() => true))

    await database.client`update nuxt_stack_avatars.owners set is_public = false`
    expect((await read(hashes[0]!, true))?.isPublic).toBe(true)
    setSystemTime(Date.now() + 61_000)
    const [again, asked] = await counted(() => read(hashes[0]!, true))
    setSystemTime()
    expect([again?.isPublic, asked]).toEqual([false, 1])
  })

  test('the small copies kept in memory are bounded by bytes: the oldest go', async () => {
    /* 100 KB each, twelve megabytes together, past the bound of eight. */
    await database.client`
      insert into nuxt_stack_avatars.images (hash, small, large)
      select lpad(n::text, 64, '0'), decode(repeat('ab', 102400), 'hex'), ''::bytea from generate_series(1, 120) n`
    const hashes = Array.from({ length: 120 }, (_, index) => String(index + 1).padStart(64, '0'))
    const read = createReads(db)
    for (const hash of hashes) await read(hash, true)

    const [, newest] = await counted(() => read(hashes.at(-1)!, true))
    const [, oldest] = await counted(() => read(hashes[0]!, true))

    expect([newest, oldest]).toEqual([0, 1])
  })

  test('an unknown picture is nobody’s and is not kept', async () => {
    const read = createReads(db)
    const [first, asked] = await counted(() => read('f'.repeat(64), true))
    const [, again] = await counted(() => read('f'.repeat(64), true))

    expect([first, asked, again]).toEqual([undefined, 1, 1])
  })
})
