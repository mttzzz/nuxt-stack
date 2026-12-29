/* PEOPLE'S FILES go straight to the storage, past the server. The server issues a ticket: a row in the table and a signed PUT. A write takes the
   key of a ticket, not an address, so nobody can name a foreign file, and an abandoned one goes away by itself.

   A row in `tickets` means the file belongs to nobody. One place deletes files, `collect`, and only by these rows: the object first, then the row,
   so a clean-up that fell halfway leaves no file without a trace. */

import { createHash, randomUUID } from 'node:crypto'

import { and, type AnyRelations, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgInsertValue, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { defineAuthenticatedEventHandler } from '../access/server/index.ts'
import { isFields } from '../errors/fields.ts'
import { describeFailure } from '../errors/index.ts'
import { createOwnError } from '../errors/own.ts'
import { badRequestAppError, conflictAppError, createAppError } from '../errors/server.ts'
import { KEY_HEADER } from '../operations/headers.ts'
import { createOperations, type OperationEvent, type OperationsDatabase } from '../operations/index.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { type Storage, StorageError } from '../storage/index.ts'
import { settlePooled } from '../storage/pooled.ts'
import { say } from '../words/errors/index.ts'
import { formatOf, readStart } from './content.ts'
import { type FileFacts, faultOf, type FileRule, fileTypeOf, mimeOf, type UploadTicket, wordsOf } from './rules.ts'
import { tickets } from './schema.ts'

export type { UploadTicket } from './rules.ts'

const logger = createLogger('uploads')

const COLLECT_PARALLEL = 8
/* A part of the package with files of its own (`/voice`) has uploads of its own under such a purpose and cleans after itself: neither
   clean-up speaks about the other's files. */
const PACKAGE_PURPOSE = 'nuxt-stack/'
/* Postgres takes at most 65,535 parameters in a statement, and a row of `release` carries eight. */
const ROWS_PER_STATEMENT = 5_000
/* The type goes into a signed header and into a column of the project; no real one is longer. */
const CARRIED_TYPE = /^[\u0020-\u007E]{1,100}$/u
/* The extension goes into the address, and the browser sent the name. */
const EXTENSION = /\.[\p{L}\p{N}]{1,16}$/u
const MEGABYTE = 1024 * 1024
const PRIVATE = { acl: 'private' } as const

const hoursAgo = (hours: number) => sql`now() - make_interval(hours => ${hours})`

/* An hour of margin: a transaction that spent a ticket at the very last moment has ended by then. */
const COLLECTED_BEFORE = hoursAgo(1)

/** A drizzle database over postgres.js or Bun.SQL. */
export type UploadsDatabase = OperationsDatabase & Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'delete'>

type TransactionOf<Db extends UploadsDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

/** An event behind `defineProtectedEventHandler`: the module takes who uploads from it, not from the request body. */
export interface UploadEvent extends OperationEvent {
  readonly context: { readonly user: { readonly id: string } }
}

/** An uploaded file. `type` is the real one, by content, when the rule names formats. */
export interface Upload extends FileFacts {
  key: string
}

export interface UploadPurpose {
  rule: FileRule
  /** The folder of a target: `(dealId) => `deals/${dealId}``. */
  folder: (target: string) => string
  /** Folders where the files of a target lay before: `release` accepts them too, nothing is written there. */
  formerFolders?: (target: string) => readonly string[]
  /** A storage of its own: the signature pins the access to a file. */
  storage?: Storage
  /** Only a signed address opens the files, though the storage writes public ones. */
  isPrivate?: boolean
  /** How much one person may have uploaded and not written within the day a ticket lives; without it, any amount. */
  unwritten?: { files: number; maxMb: number }
  /** What goes away with a file: previews, a cache entry. The clean-up calls it, so a repeat must be harmless. */
  onDelete?: (key: string) => Promise<unknown>
}

export interface UploadsOptions<Db extends UploadsDatabase, Purpose extends string> {
  db: Db
  storage: Storage
  purposes: Readonly<Record<Purpose, UploadPurpose>>
  /** The address of the `relay` endpoint: a browser that cannot reach the storage sends the file through it. */
  relayUrl?: string
}

interface UploadsBody {
  keys: readonly string[]
}

/* As many files as keys: with `keys: z.tuple([z.string()])` there is exactly one, and `[file]` in `save` is always there. */
type FilesOf<Keys extends readonly string[]> = { [Index in keyof Keys]: Upload }

export interface WriteOptions<Tx, Body extends UploadsBody, Prepared, Saved> {
  /** Whose file it is: the same as when the ticket was issued. */
  target: string
  /** The whole request body: `keys` are the tickets, and the rest tells a repeat from another write. */
  body: Body
  /** Slow work before the transaction: re-encoding, checking a photo. A repeat may run it again. */
  prepare?: (files: FilesOf<Body['keys']>) => Promise<Prepared>
  /** Writes to the database. The result is plain JSON: it waits a day for a repeat. */
  save: (tx: Tx, files: FilesOf<Body['keys']>, prepared: Prepared) => Promise<Saved>
}

/* A ticket that is foreign, expired or spent; with a name, a file that has not arrived. */
const lost = (name?: string) =>
  createOwnError({
    statusCode: 422,
    code: 'UPLOAD_NOT_FOUND',
    message: say.refusals.UPLOAD_NOT_FOUND({ name }),
    said: { word: 'UPLOAD_NOT_FOUND', values: { name } },
  })

const unavailable = (cause: unknown) =>
  createAppError({ statusCode: 502, code: 'STORAGE_UNAVAILABLE', message: say.refusals.STORAGE_UNAVAILABLE, cause })

/* The body of a ticket request as it came: nobody has checked it. */
function factsOf(file: unknown): FileFacts {
  const { name, size, type } = isFields(file) ? file : {}
  if (typeof name !== 'string' || typeof type !== 'string' || !Number.isSafeInteger(size) || Number(size) < 0) {
    throw badRequestAppError(say.noFileFacts)
  }
  const known = fileTypeOf({ name, type })
  return { name, size: Number(size), type: CARRIED_TYPE.test(known) ? known : 'application/octet-stream' }
}

/**
 * The uploads of a project:
 *
 *     export const uploads = createUploads({
 *       db,
 *       storage,
 *       purposes: { contract: { rule: FILE_RULES.contract, folder: (dealId) => `deals/${dealId}` } },
 *     })
 */
export function createUploads<Db extends UploadsDatabase, Purpose extends string>({
  db,
  storage,
  purposes,
  relayUrl,
}: UploadsOptions<Db, Purpose>) {
  const { runOnceInTransaction } = createOperations({ db })
  const known = new Map(
    Object.entries<UploadPurpose>(purposes).map(([name, purpose]) => [name, { storage, ...purpose }]),
  )

  function purposeOf(name: string) {
    const purpose = known.get(name)
    if (purpose === undefined) throw new Error(`[nuxt-stack] uploads have no purpose «${name}»`)
    return purpose
  }

  /* An empty target would give a folder shared by everyone, and through it foreign files could be reached. */
  function placeOf(name: string, target: string) {
    if (!target) throw new Error(`[nuxt-stack] upload «${name}»: the target is not named`)
    const purpose = purposeOf(name)
    return { ...purpose, folder: purpose.folder(target) }
  }

  /* The tickets of a person that no write has spent are what they have uploaded and left. */
  async function insertWithin(
    row: PgInsertValue<typeof tickets> & { purpose: string; userId: string; size: number },
    { files, maxMb }: NonNullable<UploadPurpose['unwritten']>,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      /* Requests of one person count one after another. */
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`uploads:${row.purpose}:${row.userId}`}, 0))`,
      )
      const [held] = await tx
        .select({
          files: sql<number>`count(*)::int`,
          bytes: sql<number>`coalesce(sum(${tickets.size}), 0)::float8`,
        })
        .from(tickets)
        .where(and(eq(tickets.userId, row.userId), eq(tickets.purpose, row.purpose), gt(tickets.expiresAt, sql`now()`)))
      if (held!.files >= files || held!.bytes + row.size > maxMb * MEGABYTE) {
        throw createAppError({
          statusCode: 429,
          code: 'UPLOADS_LIMIT',
          message: say.refusals.UPLOADS_LIMIT,
        })
      }
      await tx.insert(tickets).values(row)
    })
  }

  /** A ticket for one file: `file` is a request body with `name`, `size` and `type`. The endpoint has checked the right to the target itself. */
  async function issue(
    { context }: Pick<UploadEvent, 'context'>,
    purpose: Purpose,
    { target, file }: { target: string; file: unknown },
  ): Promise<UploadTicket> {
    const { folder, rule, storage: own, isPrivate, unwritten } = placeOf(purpose, target)
    const { name, size, type } = factsOf(file)
    const problem = rule.check({ name, size, type })
    if (problem !== undefined) {
      const fault = faultOf({ name, size, type }, rule)
      /* A project may have put a check of its own into the rule. */
      const said = fault && wordsOf(fault) === problem ? fault : undefined
      throw createOwnError({ statusCode: 422, code: 'VALIDATION_ERROR', message: problem, said })
    }

    /* HEIC gets no extension: it is re-encoded under the same key. */
    const extension = type === mimeOf('HEIC') ? '' : (EXTENSION.exec(name)?.[0] ?? '')
    const key = `${folder}/${randomUUID()}${extension}`
    /* Signing needs no network and goes first: wrong storage settings leave no row behind. */
    const ticket = own.presignUpload({ key, contentType: type, size, ...(isPrivate && PRIVATE) })
    const expiresAt = sql`now() + interval '24 hours'`
    const row = { key, purpose, target, userId: context.user.id, name, type, size, expiresAt }
    if (unwritten === undefined) await db.insert(tickets).values(row)
    else await insertWithin(row, unwritten)
    return relayUrl === undefined ? ticket : { ...ticket, relayUrl: `${relayUrl}?key=${encodeURIComponent(key)}` }
  }

  /* Has the file arrived, and is it what was promised? The signature has pinned the size. */
  async function inspect({ key, name, type }: typeof tickets.$inferSelect, purpose: string): Promise<Upload> {
    const { rule, storage: own } = purposeOf(purpose)
    const stored = await readStart(own, key).catch((error: unknown) => {
      throw unavailable(error)
    })
    if (stored === null) throw lost(name)
    if (rule.formats === undefined) return { key, name, type, size: stored.size }
    const format = formatOf(stored.start, rule.formats)
    if (format === undefined) {
      const values = { name, formats: rule.formats }
      throw createOwnError({
        statusCode: 422,
        code: 'UPLOAD_DAMAGED',
        message: say.refusals.UPLOAD_DAMAGED(values),
        said: { word: 'UPLOAD_DAMAGED', values },
      })
    }
    return { key, name, type: mimeOf(format), size: stored.size }
  }

  /**
   * Writes what was uploaded: the tickets were issued to this person for this target, the files are in the storage, and `save` spends the tickets
   * in one transaction with the record. The operation key is the tickets themselves: a repeat by the browser or the person gets the first answer.
   */
  async function write<Body extends UploadsBody, Saved, Prepared = undefined>(
    event: UploadEvent,
    purpose: Purpose,
    options: WriteOptions<TransactionOf<Db>, Body, Prepared, Saved>,
  ): Promise<Saved>
  async function write(
    event: UploadEvent,
    purpose: Purpose,
    { target, body, prepare, save }: WriteOptions<TransactionOf<Db>, UploadsBody, unknown, unknown>,
  ): Promise<unknown> {
    placeOf(purpose, target)
    const { user } = event.context
    const { keys } = body
    const own = and(
      inArray(tickets.key, [...keys]),
      eq(tickets.userId, user.id),
      eq(tickets.purpose, purpose),
      eq(tickets.target, target),
      gt(tickets.expiresAt, sql`now()`),
    )

    async function ready(): Promise<[Upload[], unknown]> {
      const rows = new Map((await db.select().from(tickets).where(own)).map((row) => [row.key, row]))
      const files = await Promise.all(
        keys.map((key) => {
          const row = rows.get(key)
          if (row === undefined) throw lost()
          return inspect(row, purpose)
        }),
      )
      return [files, await prepare?.(files)]
    }

    /* A failed preparation is no answer yet: meanwhile the first attempt may have written everything, and the tickets are gone. */
    const [attempt] = await Promise.allSettled([ready()])
    const headers = new Headers(event.req.headers)
    if (keys.length > 0) headers.set(KEY_HEADER, createHash('sha256').update(keys.join('\n')).digest('hex'))
    const { method, url } = event.req
    try {
      return await runOnceInTransaction(
        { req: { method, url, headers }, url: event.url, res: event.res },
        {
          userId: user.id,
          body: { target, body },
          async run(tx) {
            if (attempt.status === 'rejected') throw attempt.reason
            const spent = keys.length === 0 ? [] : await tx.delete(tickets).where(own).returning({ key: tickets.key })
            if (spent.length !== keys.length) throw lost()
            return save(tx, ...attempt.value)
          },
          reply: (saved) => saved,
        },
      )
    } catch (error) {
      if (describeFailure(error).code !== 'OPERATION_KEY_REUSED') throw error
      throw conflictAppError(say.filesSaved, { cause: error })
    }
  }

  /** The files of a deleted record, in its transaction: the next clean-up erases them, and a rollback loses nothing. `files` are keys or
   *  public addresses from the database. One outside the folders of the target stays in the storage — a record cannot delete a foreign file —
   *  and is named in the log. */
  async function release(
    tx: Pick<UploadsDatabase, 'insert'>,
    purpose: Purpose,
    { target, files }: { target: string; files: readonly (string | null | undefined)[] },
  ): Promise<void> {
    const { folder, formerFolders, storage: own } = placeOf(purpose, target)
    const folders = [folder, ...(formerFolders?.(target) ?? [])]
    const keys = new Set<string>()
    const left: string[] = []
    for (const file of files) {
      if (!file) continue
      const [key] = folders.flatMap((dir) => own.keyUnder(dir, file) ?? own.keyUnder(dir, own.publicUrl(file)) ?? [])
      if (key === undefined) left.push(file)
      else keys.add(key)
    }
    if (left.length > 0) {
      logger.warn('release: files outside the folders of the target stay in the storage', {
        purpose,
        target,
        files: left,
      })
    }
    const expiresAt = COLLECTED_BEFORE
    const rows = [...keys].map((key) => ({ key, purpose, target, userId: '', name: '', type: '', size: 0, expiresAt }))
    for (let start = 0; start < rows.length; start += ROWS_PER_STATEMENT) {
      // oxlint-disable-next-line no-await-in-loop -- a transaction has one connection
      await tx
        .insert(tickets)
        .values(rows.slice(start, start + ROWS_PER_STATEMENT))
        .onConflictDoUpdate({ target: tickets.key, set: { expiresAt } })
    }
  }

  /** The clean-up, once an hour: files nobody wrote within a day, and files of deleted records. */
  async function collect(): Promise<{ deleted: number }> {
    const expired = await db
      .select({ key: tickets.key, purpose: tickets.purpose })
      .from(tickets)
      .where(lt(tickets.expiresAt, COLLECTED_BEFORE))
    /* A purpose renamed, removed or added by another build: its storage and `onDelete` are unknown here, so its files wait. */
    const isPackageOnly = [...known.keys()].every((purpose) => purpose.startsWith(PACKAGE_PURPOSE))
    const unknown = new Set(
      expired
        .map(({ purpose }) => purpose)
        .filter((purpose) => !isPackageOnly && !known.has(purpose) && !purpose.startsWith(PACKAGE_PURPOSE)),
    )
    if (unknown.size > 0) {
      logger.warn('collect: files of purposes this build does not know stay in the storage', { purposes: [...unknown] })
    }
    const mine = expired.filter(({ purpose }) => known.has(purpose))
    await settlePooled('uploads clean-up', mine, COLLECT_PARALLEL, async ({ key, purpose }) => {
      const { onDelete, storage: own } = purposeOf(purpose)
      await onDelete?.(key)
      await own.delete(key)
      await db.delete(tickets).where(eq(tickets.key, key))
    })
    return { deleted: mine.length }
  }

  /**
   * The differences between the bucket and the database, read only: `lost` are records without a file, `orphans` are files older than two days
   * without a record or a ticket. `refs` are keys or public addresses from all tables of the project that hold them.
   */
  async function audit(refs: Iterable<string | null>): Promise<{ lost: string[]; orphans: string[] }> {
    const recorded = new Set<string>()
    const stored = new Map<string, Date | null>()
    const addresses = [...refs]
    for (const { folder, storage: own } of known.values()) {
      /* The common start of this purpose's folders: `deals/<target>/files` → `deals/`. */
      const prefix = `${folder('\0')}/`.split('\0')[0]!
      for (const address of addresses) {
        const key = address && (own.keyOf(address) ?? address)
        if (key?.startsWith(prefix)) recorded.add(key)
      }
      let after: string | undefined
      do {
        // oxlint-disable-next-line no-await-in-loop -- the previous page names the next one
        const page = await own.list({ prefix, after })
        for (const { key, lastModified } of page.objects) stored.set(key, lastModified)
        after = page.next
      } while (after !== undefined)
    }
    /* An expired ticket the clean-up never took excuses no file: it means the clean-up does not run. */
    const rows = await db
      .select({ key: tickets.key })
      .from(tickets)
      .where(gt(tickets.expiresAt, hoursAgo(3)))
    const waiting = new Set(rows.map(({ key }) => key))
    /* What was written while the audit ran is not in `refs`. */
    const settledAt = Date.now() - 48 * 3_600_000
    const isOrphan = ([key, at]: [string, Date | null]) =>
      at !== null && at.getTime() < settledAt && !recorded.has(key) && !waiting.has(key)
    return {
      lost: [...recorded].filter((key) => !stored.has(key)),
      orphans: [...stored].filter(isOrphan).map(([key]) => key),
    }
  }

  /** THE WAY THROUGH THE SERVER, `server/api/uploads.put.ts`: the file goes as a stream, never held in memory. Where, what and how big come from
   *  the ticket, not from the request. Files over 128 MB need `stack.server.bodyLimitsMb`. */
  const relay = defineAuthenticatedEventHandler(async (event) => {
    const key = event.url.searchParams.get('key') ?? ''
    const [ticket] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.key, key), eq(tickets.userId, event.context.user.id), gt(tickets.expiresAt, sql`now()`)))
    /* A ticket of a purpose this instance does not have is another instance's: the same words as for a foreign one. */
    if (ticket === undefined || !known.has(ticket.purpose)) throw lost()
    const { purpose, size, type } = ticket
    if (event.req.headers.get('content-length') !== String(size)) {
      throw badRequestAppError(say.wrongFileSize)
    }
    const { storage: own, isPrivate } = purposeOf(purpose)
    const { headers, uploadUrl } = own.presignUpload({ key, contentType: type, size, ...(isPrivate && PRIVATE) })
    try {
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        body: event.req.body,
        /* Without a length the body would go chunked, which S3 does not take. */
        headers: { ...headers, 'content-length': String(size) },
      })
      if (!response.ok) throw new StorageError(response.status, await response.text(), 'PutObject')
    } catch (error) {
      throw event.req.signal.aborted ? badRequestAppError(say.uploadInterrupted) : unavailable(error)
    }
    return { key }
  })

  return { issue, write, release, collect, audit, relay }
}
