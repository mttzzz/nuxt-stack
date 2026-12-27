/* THE WRITES. They run one after another, in every pod: owners with the same picture share its row, and a dropped picture may be taken
   again while it is being cleaned up. One lock for all of them is enough: pictures change rarely, and the copies are made before it. */

import { createHash } from 'node:crypto'

import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { AnyRelations } from 'drizzle-orm/relations'

import type { SessionUser } from '../access/index.ts'
import { isFields } from '../errors/fields.ts'
import { notFoundAppError } from '../errors/server.ts'
import { codeOf, quietFor } from '../postgres/quiet.ts'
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
/* How long a transaction of the package's own waits for a row of the project's, well under `deadlock_timeout`, and how often it goes again. */
const ROW_PATIENCE = sql`set local lock_timeout = '300ms'`
const ATTEMPTS = 10
const LOCK_NOT_AVAILABLE = '55P03'
/* For a query over `images`: nobody's picture any more. */
const unused = sql`not exists (select from ${owners} where ${owners.hash} = ${images.hash})`

export interface Store<Db extends AvatarDatabase> {
  /** The person's own word, from a route: a picture, or none. */
  choose: (owner: string, bytes: Uint8Array | null) => Promise<AvatarSaved>
  /** A picture from another system, in the caller's transaction: `bytes` of a JPEG, PNG, WebP or GIF. Never over one the person has chosen
   *  or taken away: then `undefined`. `chosen: true` marks it as the person's own, for the one-time move of old pictures. The bytes the
   *  owner's picture was made of already are answered with it and write nothing. `null`: the other system has no picture any more, an
   *  imported one goes. */
  put: (
    tx: TransactionOf<Db>,
    owner: string,
    bytes: Uint8Array | null,
    options?: { chosen?: boolean },
  ) => Promise<AvatarSaved | undefined>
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

  /* A transaction of its own, or a savepoint in the caller's: a refusal undoes this write whole and leaves the caller's going.
     The caller's may hold the owner's row and wait for our lock while ours, holding the lock, waits for that row: a circle Postgres would end
     by aborting either. So a transaction of our own gives up on a row soon, which lets the lock go, and goes again. */
  async function locked<Result>(on: AvatarDatabase, work: (tx: Tx) => Promise<Result>, attempt = 1): Promise<Result> {
    try {
      return await on.transaction(async (tx) => {
        await tx.execute(LOCK)
        if (on === db) await tx.execute(ROW_PATIENCE)
        const result = await work(tx)
        /* A picture dropped a day ago goes with the next write, not by a tick of its own. */
        await tx.execute(sql`delete from ${images} where ${images.droppedAt} < now() - interval '1 day' and ${unused}`)
        return result
      })
    } catch (error) {
      if (on !== db || attempt === ATTEMPTS || codeOf(error) !== LOCK_NOT_AVAILABLE) throw error
      return locked(on, work, attempt + 1)
    }
  }

  /* What `put` answers without a write: the picture it has made of these very bytes, none where there is none to take away, or nothing over
     the person's own word. */
  async function settled(
    on: AvatarDatabase,
    owner: string,
    source: string | null,
    chosen: boolean,
  ): Promise<{ answer: AvatarSaved | undefined } | undefined> {
    const [row] = await on
      .select({ hash: owners.hash, chosen: owners.chosen, source: owners.source })
      .from(owners)
      .where(eq(owners.owner, owner))
    if (source !== null && row?.hash && row.source === source && (row.chosen || !chosen)) {
      return { answer: { image: avatarAddress(row.hash) } }
    }
    if (row?.chosen) return { answer: undefined }
    return source === null && !row ? { answer: { image: null } } : undefined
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

  async function write(tx: Tx, owner: string, hash: string | null): Promise<void> {
    const answer = await save(tx, owner, hash === null ? null : avatarAddress(hash))
    /* postgres.js and Bun.SQL answer a write with `count`, `returning()` with an array; a `save` that answers nothing is taken at its
       word. */
    const written =
      isFields(answer) && 'count' in answer ? answer.count : Array.isArray(answer) ? answer.length : undefined
    if (written === 0) throw notFoundAppError('Менять фото не у кого: запись удалена')
  }

  interface Word {
    hash: string | null
    chosen: boolean
    source?: string | null
    /** When it was said; now, unless it is moved from another login. */
    changedAt?: SQL
  }

  /* The clock, not the start of the transaction: the caller's may be long, and the order of writes is the order of the lock. */
  async function assign(
    tx: Tx,
    owner: string,
    { hash, chosen, source = null, changedAt = sql`clock_timestamp()` }: Word,
  ): Promise<void> {
    const [before] = await tx.select({ hash: owners.hash }).from(owners).where(eq(owners.owner, owner))
    const row = { hash, chosen, source, isPublic: isPublic?.(owner) === true, changedAt }
    await tx
      .insert(owners)
      .values({ owner, ...row })
      .onConflictDoUpdate({ target: owners.owner, set: row })
    if (before?.hash && before.hash !== hash) await drop(tx, before.hash)
    await write(tx, owner, hash)
  }

  /* As if it had never been imported: the row goes, so nothing here reads as the person's own word. */
  async function withdraw(tx: Tx, owner: string): Promise<void> {
    const [gone] = await tx.delete(owners).where(eq(owners.owner, owner)).returning({ hash: owners.hash })
    if (gone?.hash) await drop(tx, gone.hash)
    await write(tx, owner, null)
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
      await assign(tx, owner, { hash: picture?.hash ?? null, chosen: true })
    })
    await tell(owner)
    return { image: picture ? avatarAddress(picture.hash) : null }
  }

  const put: Store<Db>['put'] = (tx, owner, bytes, { chosen = false } = {}) =>
    quiet(async () => {
      const source = bytes && createHash('sha256').update(bytes).digest('hex')
      /* Asked before the copies are made: an import that repeats brings mostly what it has brought before. */
      const before = await settled(tx, owner, source, chosen)
      if (before) return before.answer
      const picture = bytes && (await copiesOf(bytes, IMPORT_PIXELS))
      return locked(tx, async (own) => {
        /* And asked again: the person may have chosen meanwhile. */
        const since = await settled(own, owner, source, chosen)
        if (since) return since.answer
        if (!picture) {
          await withdraw(own, owner)
          return { image: null }
        }
        await keep(own, picture)
        await assign(own, owner, { hash: picture.hash, chosen, source })
        return { image: avatarAddress(picture.hash) }
      })
    })

  const remove: Store<Db>['remove'] = (tx, owner) =>
    quiet(() => locked(tx, (own) => assign(own, owner, { hash: null, chosen: true })))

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
        /* The login that is left behind may be deleted already: what `save` answers about it is not asked. */
        if (theirs.hash) await save(own, from, null)
        /* The person's own choice beats an import, and of two choices the later one. */
        if (!mine || (theirs.chosen && (!mine.chosen || rows.at(-1) === theirs))) {
          /* With the time it was said at, or the next login merged into this one would lose to it with a later word. */
          const changedAt = sql`(select ${owners.changedAt} from ${owners} where ${owners.owner} = ${from})`
          await assign(own, to, { ...theirs, changedAt })
        }
        await own.delete(owners).where(eq(owners.owner, from))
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
