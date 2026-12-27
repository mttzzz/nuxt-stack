/* THE WRITES. They run one after another, in every pod: owners with the same picture share its row, and a dropped picture may be taken
   again while it is being cleaned up. One lock for all of them is enough: pictures change rarely, and the copies are made before it. */

import { and, eq, inArray, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { AnyRelations } from 'drizzle-orm/relations'

import type { SessionUser } from '../access/index.ts'
import { isFields } from '../errors/fields.ts'
import { notFoundAppError } from '../errors/server.ts'
import { quietFor } from '../postgres/quiet.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { copiesOf, IMPORT_PIXELS, type Picture, UPLOAD_PIXELS } from './images.ts'
import { images, owners, SCHEMA_NAME } from './schema.ts'
import { avatarAddress, type AvatarSaved } from './types.ts'

/** A drizzle database over postgres.js or Bun.SQL. */
export type AvatarDatabase = Pick<
  PgAsyncDatabase<PgQueryResultHKT, AnyRelations>,
  'delete' | 'execute' | 'insert' | 'select' | 'transaction' | 'update'
>

export type TransactionOf<Db extends AvatarDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

export interface AvatarsOptions<Db extends AvatarDatabase = AvatarDatabase> {
  db: Db
  /** The project's own column, in the same transaction: `tx.update(users).set({ image }).where(eq(users.id, owner))`. An answer that says
   *  no row was written (`count: 0`, an empty `returning()`) means the owner is gone, and the whole write is undone. */
  save: (tx: TransactionOf<Db>, owner: string, image: string | null) => unknown
  /** Who may change somebody else's picture; without it nobody. */
  mayEdit?: (user: SessionUser, owner: string) => boolean | Promise<boolean>
  /** Owners whose picture a guest sees too; asked at each write of the owner's picture. */
  isPublic?: (owner: string) => boolean
  /** The project's live signal, after the commit of a write the package made in a transaction of its own. */
  changed?: (owner: string) => unknown
}

export const quiet = quietFor('avatars')
const logger = createLogger('avatars')

const LOCK = sql`select pg_advisory_xact_lock(hashtextextended(${SCHEMA_NAME}, 0))`
/* For a query over `images`: nobody's picture any more. */
const unused = sql`not exists (select from ${owners} where ${owners.hash} = ${images.hash})`

export interface Store<Db extends AvatarDatabase> {
  /** The person's own word, from a route: a picture, or none. */
  choose: (owner: string, bytes: Uint8Array | null) => Promise<AvatarSaved>
  /** A picture from another system, in the caller's transaction: `bytes` of a JPEG, PNG, WebP or GIF. Never over one the person has chosen
   *  or taken away: then `undefined`. `chosen: true` marks it as the person's own, for the one-time move of old pictures. */
  put: (
    tx: TransactionOf<Db>,
    owner: string,
    bytes: Uint8Array,
    options?: { chosen?: boolean },
  ) => Promise<{ image: string } | undefined>
  /** Takes the picture away and remembers that the person has none, in the caller's transaction. */
  remove: (tx: TransactionOf<Db>, owner: string) => Promise<void>
  /** The person is deleted: the copies go at once unless somebody else has the same picture. `save` is not called. In the caller's
   *  transaction when given; call it before the row is deleted. */
  forget: (owner: string, tx?: TransactionOf<Db>) => Promise<void>
  /** Two logins are one person: the picture of `from` becomes `to`'s unless `to` has a later word of its own. In the caller's transaction
   *  when given. */
  move: (from: string, to: string, tx?: TransactionOf<Db>) => Promise<void>
}

export function createStore<Db extends AvatarDatabase>({ db, save, isPublic, changed }: AvatarsOptions<Db>): Store<Db> {
  type Tx = TransactionOf<Db>

  /* A transaction of its own, or a savepoint in the caller's: a refusal undoes this write whole and leaves the caller's going. */
  function locked<Result>(on: AvatarDatabase, work: (tx: Tx) => Promise<Result>): Promise<Result> {
    return on.transaction(async (tx) => {
      await tx.execute(LOCK)
      const result = await work(tx)
      /* A picture dropped a day ago goes with the next write, not by a tick of its own. */
      await tx.execute(sql`delete from ${images} where ${images.droppedAt} < now() - interval '1 day' and ${unused}`)
      return result
    })
  }

  async function isChosen(on: AvatarDatabase, owner: string): Promise<boolean> {
    const [row] = await on.select({ chosen: owners.chosen }).from(owners).where(eq(owners.owner, owner))
    return row?.chosen === true
  }

  async function keep(tx: AvatarDatabase, { hash, small, large }: Picture): Promise<void> {
    await tx
      .insert(images)
      .values({ hash, small, large })
      .onConflictDoUpdate({
        target: images.hash,
        set: { droppedAt: null },
      })
  }

  /* Open tabs still ask for a picture that has just been replaced, so it stays for a day. */
  async function drop(tx: AvatarDatabase, hash: string): Promise<void> {
    await tx
      .update(images)
      .set({ droppedAt: sql`clock_timestamp()` })
      .where(and(eq(images.hash, hash), unused))
  }

  async function assign(tx: Tx, owner: string, hash: string | null, chosen: boolean): Promise<void> {
    const [before] = await tx.select({ hash: owners.hash }).from(owners).where(eq(owners.owner, owner))
    /* The clock, not the start of the transaction: the caller's may be long, and the order of writes is the order of the lock. */
    const row = { hash, chosen, isPublic: isPublic?.(owner) === true, changedAt: sql`clock_timestamp()` }
    await tx
      .insert(owners)
      .values({ owner, ...row })
      .onConflictDoUpdate({ target: owners.owner, set: row })
    if (before?.hash && before.hash !== hash) await drop(tx, before.hash)
    const answer = await save(tx, owner, hash === null ? null : avatarAddress(hash))
    /* postgres.js and Bun.SQL answer a write with `count`, `returning()` with an array; a `save` that answers nothing is taken at its
       word. */
    const written =
      isFields(answer) && 'count' in answer ? answer.count : Array.isArray(answer) ? answer.length : undefined
    if (written === 0) throw notFoundAppError('Менять фото не у кого: запись удалена')
  }

  async function tell(owner: string): Promise<void> {
    try {
      await changed?.(owner)
    } catch (error) {
      /* The kind only: the text may quote what the signal carries. */
      logger.warn('сигнал об изменении не отправлен', { error: error instanceof Error ? error.name : typeof error })
    }
  }

  async function choose(owner: string, bytes: Uint8Array | null): Promise<AvatarSaved> {
    const picture = bytes && (await copiesOf(bytes, UPLOAD_PIXELS))
    await locked(db, async (tx) => {
      if (picture) await keep(tx, picture)
      await assign(tx, owner, picture?.hash ?? null, true)
    })
    await tell(owner)
    return { image: picture ? avatarAddress(picture.hash) : null }
  }

  const put: Store<Db>['put'] = (tx, owner, bytes, { chosen = false } = {}) =>
    quiet(async () => {
      /* Asked before the copies are made: an import that repeats meets the person's own choice again and again. */
      if (await isChosen(tx, owner)) return undefined
      const picture = await copiesOf(bytes, IMPORT_PIXELS)
      return locked(tx, async (own) => {
        /* And asked again: the person may have chosen meanwhile. */
        if (await isChosen(own, owner)) return undefined
        await keep(own, picture)
        await assign(own, owner, picture.hash, chosen)
        return { image: avatarAddress(picture.hash) }
      })
    })

  const remove: Store<Db>['remove'] = (tx, owner) => quiet(() => locked(tx, (own) => assign(own, owner, null, true)))

  async function forget(owner: string, tx?: Tx): Promise<void> {
    await quiet(() =>
      locked(tx ?? db, async (own) => {
        const [gone] = await own.delete(owners).where(eq(owners.owner, owner)).returning({ hash: owners.hash })
        if (gone?.hash) await own.delete(images).where(and(eq(images.hash, gone.hash), unused))
      }),
    )
    if (!tx) await tell(owner)
  }

  async function move(from: string, to: string, tx?: Tx): Promise<void> {
    /* Moved onto itself, the row would be deleted as the other's. */
    if (from === to) return
    const moved = await quiet(() =>
      locked(tx ?? db, async (own) => {
        /* In the order of the writes: the database keeps microseconds, a `Date` does not. */
        const rows = await own
          .select()
          .from(owners)
          .where(inArray(owners.owner, [from, to]))
          .orderBy(owners.changedAt)
        const theirs = rows.find(({ owner }) => owner === from)
        if (!theirs) return false
        const mine = rows.find(({ owner }) => owner === to)
        await own.delete(owners).where(eq(owners.owner, from))
        /* The login that is left behind may be deleted already: what `save` answers about it is not asked. */
        if (theirs.hash) await save(own, from, null)
        /* The person's own choice beats an import, and of two choices the later one. */
        if (!mine || (theirs.chosen && (!mine.chosen || rows.at(-1) === theirs))) {
          await assign(own, to, theirs.hash, theirs.chosen)
        }
        if (theirs.hash) await drop(own, theirs.hash)
        return true
      }),
    )
    if (moved && !tx) {
      await tell(from)
      await tell(to)
    }
  }

  return { choose, put, remove, forget, move }
}
