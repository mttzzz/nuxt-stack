/* ФАЙЛЫ ЛЮДЕЙ — ПРЯМО В ХРАНИЛИЩЕ, мимо сервера. Сервер выдаёт билет: строку в таблице и подписанный PUT. Запись принимает не адрес, а ключ
   билета, поэтому чужой файл не назвать, а брошенный уберётся сам.

   Есть строка в `tickets` — файл ничей. Удаляет файлы одно место, `collect`, и только по этим строкам: сначала объект, потом строку, чтобы
   упавшая на полпути уборка не оставила файла без следа. */

import { createHash, randomUUID } from 'node:crypto'

import { and, type AnyRelations, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

import { defineAuthenticatedEventHandler } from '../access/server/index.ts'
import { isFields } from '../errors/fields.ts'
import { describeFailure } from '../errors/index.ts'
import { badRequestAppError, conflictAppError, createAppError, validationAppError } from '../errors/server.ts'
import { KEY_HEADER } from '../operations/headers.ts'
import { createOperations, type OperationEvent, type OperationsDatabase } from '../operations/index.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { type Storage, StorageError } from '../storage/index.ts'
import { settlePooled } from '../storage/pooled.ts'
import { formatOf, readStart } from './content.ts'
import { type FileFacts, type FileRule, fileTypeOf, formatList, mimeOf, type UploadTicket } from './rules.ts'
import { tickets } from './schema.ts'

export type { UploadTicket } from './rules.ts'

const logger = createLogger('uploads')

const COLLECT_PARALLEL = 8
/* Postgres takes at most 65,535 parameters in a statement, and a row of `release` carries eight. */
const ROWS_PER_STATEMENT = 5_000
/* The type goes into a signed header and into a column of the project; no real one is longer. */
const CARRIED_TYPE = /^[\u0020-\u007E]{1,100}$/u
/* Расширение попадает в адрес, а имя прислал браузер. */
const EXTENSION = /\.[\p{L}\p{N}]{1,16}$/u

const hoursAgo = (hours: number) => sql`now() - make_interval(hours => ${hours})`

/* Час запаса: транзакция, успевшая потратить билет в последний миг, к этому времени закончилась. */
const COLLECTED_BEFORE = hoursAgo(1)

/** База drizzle поверх postgres.js или Bun.SQL. */
export type UploadsDatabase = OperationsDatabase & Pick<PgAsyncDatabase<PgQueryResultHKT, AnyRelations>, 'delete'>

type TransactionOf<Db extends UploadsDatabase> = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Событие под обёрткой `defineProtectedEventHandler`: кто грузит, модуль берёт из него, а не из тела запроса. */
export interface UploadEvent extends OperationEvent {
  readonly context: { readonly user: { readonly id: string } }
}

/** Загруженный файл. `type` — настоящий, по содержимому, если правило называет форматы. */
export interface Upload extends FileFacts {
  key: string
}

export interface UploadPurpose {
  rule: FileRule
  /** Каталог цели: `(dealId) => `deals/${dealId}``. */
  folder: (target: string) => string
  /** Folders where the files of a target lay before: `release` accepts them too, nothing is written there. */
  formerFolders?: (target: string) => readonly string[]
  /** Своё хранилище: доступ к файлу закрепляет подпись. */
  storage?: Storage
  /** Что уходит вместе с файлом: превью, запись в кеше. Зовёт уборка, и повтор обязан быть безвреден. */
  onDelete?: (key: string) => Promise<unknown>
}

export interface UploadsOptions<Db extends UploadsDatabase, Purpose extends string> {
  db: Db
  storage: Storage
  purposes: Readonly<Record<Purpose, UploadPurpose>>
  /** Адрес ручки `relay`: браузер, который не достаёт до хранилища, пошлёт файл через неё. */
  relayUrl?: string
}

interface UploadsBody {
  keys: readonly string[]
}

/* Файлов столько же, сколько ключей: `keys: z.tuple([z.string()])` — ровно один, и `[file]` в `save` есть всегда. */
type FilesOf<Keys extends readonly string[]> = { [Index in keyof Keys]: Upload }

export interface WriteOptions<Tx, Body extends UploadsBody, Prepared, Saved> {
  /** Чей файл: тот же, что при выдаче билета. */
  target: string
  /** Тело запроса целиком: `keys` — билеты, а по остальному видно, повтор это или другая запись. */
  body: Body
  /** Долгое до транзакции: перекодировать, проверить фото. Повтор может выполнить его второй раз. */
  prepare?: (files: FilesOf<Body['keys']>) => Promise<Prepared>
  /** Пишет в базу. Итог — простой JSON: сутки он ждёт повтора. */
  save: (tx: Tx, files: FilesOf<Body['keys']>, prepared: Prepared) => Promise<Saved>
}

/* Одни слова на чужой, просроченный и потраченный билет: в базе следа не осталось, а подсказывать чужому незачем. */
const LOST = 'Файл уже сохранён или ждал дольше суток. Обновите страницу и, если его там нет, загрузите ещё раз'

const lost = (message = LOST) => createAppError({ statusCode: 422, code: 'UPLOAD_NOT_FOUND', message })

const unavailable = (cause: unknown) =>
  createAppError({ statusCode: 502, message: 'Хранилище временно недоступно, попробуйте ещё раз', cause })

/* Тело просьбы о билете как есть: его никто не проверял. */
function factsOf(file: unknown): FileFacts {
  const { name, size, type } = isFields(file) ? file : {}
  if (typeof name !== 'string' || typeof type !== 'string' || !Number.isSafeInteger(size) || Number(size) < 0) {
    throw badRequestAppError('Не названы имя, размер или тип файла')
  }
  const known = fileTypeOf({ name, type })
  return { name, size: Number(size), type: CARRIED_TYPE.test(known) ? known : 'application/octet-stream' }
}

/**
 * Загрузки проекта:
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
    if (purpose === undefined) throw new Error(`[nuxt-stack] у загрузок нет цели «${name}»`)
    return purpose
  }

  /* Пустая цель дала бы каталог, общий для всех: через него дотянулись бы до чужого. */
  function placeOf(name: string, target: string) {
    if (!target) throw new Error(`[nuxt-stack] загрузка «${name}»: не названо, чей это файл`)
    const purpose = purposeOf(name)
    return { ...purpose, folder: purpose.folder(target) }
  }

  /** Билет на один файл: `file` — тело запроса с `name`, `size` и `type`. Право на цель ручка проверила сама. */
  async function issue(
    { context }: Pick<UploadEvent, 'context'>,
    purpose: Purpose,
    { target, file }: { target: string; file: unknown },
  ): Promise<UploadTicket> {
    const { folder, rule, storage: own } = placeOf(purpose, target)
    const { name, size, type } = factsOf(file)
    const problem = rule.check({ name, size, type })
    if (problem !== undefined) throw validationAppError(problem)

    /* HEIC — без расширения: его перекодируют под тем же ключом. */
    const extension = type === mimeOf('HEIC') ? '' : (EXTENSION.exec(name)?.[0] ?? '')
    const key = `${folder}/${randomUUID()}${extension}`
    /* Подпись считается без сети и идёт первой: неверная настройка хранилища не оставит строки. */
    const ticket = own.presignUpload({ key, contentType: type, size })
    const expiresAt = sql`now() + interval '24 hours'`
    await db.insert(tickets).values({ key, purpose, target, userId: context.user.id, name, type, size, expiresAt })
    return relayUrl === undefined ? ticket : { ...ticket, relayUrl: `${relayUrl}?key=${encodeURIComponent(key)}` }
  }

  /* Дошёл ли файл и то ли в нём, что обещано. Размер закрепила подпись. */
  async function inspect({ key, name, type }: typeof tickets.$inferSelect, purpose: string): Promise<Upload> {
    const { rule, storage: own } = purposeOf(purpose)
    const stored = await readStart(own, key).catch((error: unknown) => {
      throw unavailable(error)
    })
    if (stored === null) throw lost(`Файл «${name}» не дошёл до хранилища, загрузите его ещё раз`)
    if (rule.formats === undefined) return { key, name, type, size: stored.size }
    const format = formatOf(stored.start, rule.formats)
    if (format === undefined) {
      throw validationAppError(`Файл «${name}» повреждён или это не ${formatList(rule.formats)}`)
    }
    return { key, name, type: mimeOf(format), size: stored.size }
  }

  /**
   * Записывает загруженное: билеты выданы этому человеку под эту цель, файлы лежат в хранилище, и `save` тратит билеты в одной транзакции с
   * записью. Ключ операции — сами билеты: повтор браузера или человека с теми же файлами получает ответ первой записи.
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

    /* Отказ подготовки ещё не ответ: первая попытка могла тем временем всё записать, и билетов уже нет. */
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
      throw conflictAppError('Эти файлы уже сохранены. Обновите страницу, чтобы увидеть, с чем', { cause: error })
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

  /** Уборка, раз в час: файлы, которые не записали за сутки, и файлы удалённых записей. */
  async function collect(): Promise<{ deleted: number }> {
    const expired = await db
      .select({ key: tickets.key, purpose: tickets.purpose })
      .from(tickets)
      .where(lt(tickets.expiresAt, COLLECTED_BEFORE))
    /* A purpose renamed, removed or added by another build: its storage and `onDelete` are unknown here, so its files wait. */
    const unknown = new Set(expired.map(({ purpose }) => purpose).filter((purpose) => !known.has(purpose)))
    if (unknown.size > 0) {
      logger.warn('collect: files of purposes this build does not know stay in the storage', { purposes: [...unknown] })
    }
    const mine = expired.filter(({ purpose }) => known.has(purpose))
    await settlePooled('уборка загрузок', mine, COLLECT_PARALLEL, async ({ key, purpose }) => {
      const { onDelete, storage: own } = purposeOf(purpose)
      await onDelete?.(key)
      await own.delete(key)
      await db.delete(tickets).where(eq(tickets.key, key))
    })
    return { deleted: mine.length }
  }

  /**
   * Расхождения бакета с базой, только чтение: `lost` — записи без файла, `orphans` — файлы старше двух суток без записи и без билета.
   * `refs` — ключи или публичные адреса из всех таблиц проекта, где они лежат.
   */
  async function audit(refs: Iterable<string | null>): Promise<{ lost: string[]; orphans: string[] }> {
    const recorded = new Set<string>()
    const stored = new Map<string, Date | null>()
    const addresses = [...refs]
    for (const { folder, storage: own } of known.values()) {
      /* Общее начало каталогов этой цели: `deals/<цель>/files` → `deals/`. */
      const prefix = `${folder('\0')}/`.split('\0')[0]!
      for (const address of addresses) {
        const key = address && (own.keyOf(address) ?? address)
        if (key?.startsWith(prefix)) recorded.add(key)
      }
      let after: string | undefined
      do {
        // oxlint-disable-next-line no-await-in-loop -- следующую страницу называет предыдущая
        const page = await own.list({ prefix, after })
        for (const { key, lastModified } of page.objects) stored.set(key, lastModified)
        after = page.next
      } while (after !== undefined)
    }
    /* Просроченный билет, который уборка так и не взяла, файла не оправдывает: значит, она не ходит. */
    const rows = await db
      .select({ key: tickets.key })
      .from(tickets)
      .where(gt(tickets.expiresAt, hoursAgo(3)))
    const waiting = new Set(rows.map(({ key }) => key))
    /* Записанное, пока шла сверка, в `refs` не попало. */
    const settledAt = Date.now() - 48 * 3_600_000
    const isOrphan = ([key, at]: [string, Date | null]) =>
      at !== null && at.getTime() < settledAt && !recorded.has(key) && !waiting.has(key)
    return {
      lost: [...recorded].filter((key) => !stored.has(key)),
      orphans: [...stored].filter(isOrphan).map(([key]) => key),
    }
  }

  /** ЗАПАСНОЙ ПУТЬ, `server/api/uploads.put.ts`: файл идёт через сервер потоком, в памяти его нет. Куда, какой и сколько — из билета, а не
   *  из запроса. Файлам больше 128 МБ нужен `stack.server.bodyLimitsMb`. */
  const relay = defineAuthenticatedEventHandler(async (event) => {
    const key = event.url.searchParams.get('key') ?? ''
    const [ticket] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.key, key), eq(tickets.userId, event.context.user.id), gt(tickets.expiresAt, sql`now()`)))
    if (ticket === undefined) throw lost()
    const { purpose, size, type } = ticket
    if (event.req.headers.get('content-length') !== String(size)) {
      throw badRequestAppError('Размер файла не тот, на который выдан билет')
    }
    const { headers, uploadUrl } = purposeOf(purpose).storage.presignUpload({ key, contentType: type, size })
    try {
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        body: event.req.body,
        /* Без длины тело ушло бы кусками, а такого S3 не принимает. */
        headers: { ...headers, 'content-length': String(size) },
      })
      if (!response.ok) throw new StorageError(response.status, await response.text(), 'PutObject')
    } catch (error) {
      throw event.req.signal.aborted ? badRequestAppError('Загрузка прервана') : unavailable(error)
    }
    return { key }
  })

  return { issue, write, release, collect, audit, relay }
}
