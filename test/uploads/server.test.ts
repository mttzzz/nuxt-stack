import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { sql } from 'drizzle-orm'
import { bigint, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { HTTPError } from 'nitro/h3'
import postgres from 'postgres'

import type { Storage } from '../../src/storage/index.ts'
import { createUploads, type Upload, type UploadPurpose } from '../../src/uploads/index.ts'
import { uploadsSchema } from '../../src/uploads/migrate.ts'
import { fileRule } from '../../src/uploads/rules.ts'
import { openCommitCut } from '../operations/commit-cut.ts'
import {
  eventOf,
  openStorage,
  openUploadsDatabase,
  putBy,
  type Sample,
  SAMPLES,
  type UploadsTestDatabase,
} from './kit.ts'

setDefaultTimeout(60_000)

const records = pgTable('files', {
  id: serial('id').primaryKey(),
  deal: text('deal').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  title: text('title').notNull(),
})

/* Свой каталог на прогон: бакет у дорожки один на все тесты. */
const root = `uploads-test/${crypto.randomUUID()}`
const storage = openStorage()

const open = (db: PostgresJsDatabase, own: Storage = storage, contract: Partial<UploadPurpose> = {}) =>
  createUploads({
    db,
    storage: own,
    purposes: {
      contract: {
        rule: fileRule({ maxMb: 1, formats: ['PDF', 'JPG', 'PNG'] }),
        folder: (deal) => `${root}/deals/${deal}/files`,
        ...contract,
      },
      note: { rule: fileRule({ maxMb: 1 }), folder: (deal) => `${root}/notes-${deal}` },
    },
  })

let database: UploadsTestDatabase
let uploads: ReturnType<typeof open>

beforeAll(async () => {
  database = await openUploadsDatabase(97)
  uploads = open(database.db)
})
afterAll(async () => {
  const { objects } = await storage.list({ prefix: `${root}/` })
  await storage.deleteMany(objects.map(({ key }) => key))
  await database.close()
})
beforeEach(async () => {
  await database.client`truncate nuxt_stack_uploads.tickets, nuxt_stack_operations.operations, files restart identity`
})

const facts = ({ name, type, body }: Sample) => ({ name, type, size: body.byteLength })

/** Билет и файл по нему; отвечает ключом. */
async function put(
  sample: Sample,
  {
    user = 'anna',
    deal = '1',
    purpose = 'contract',
  }: { user?: string; deal?: string; purpose?: 'contract' | 'note' } = {},
) {
  const ticket = await uploads.issue(eventOf(user), purpose, { target: deal, file: facts(sample) })
  expect(await putBy(ticket, sample.body)).toBe(200)
  return ticket.key
}
const putMany = async <Keys extends string[]>(count: Keys['length']) =>
  (await Promise.all(Array.from({ length: count }, () => put(SAMPLES.pdf)))) as Keys

interface Attempt {
  keys: string[]
  user?: string
  deal?: string
  title?: string
  by?: ReturnType<typeof open>
  prepare?: (files: Upload[]) => Promise<unknown>
}

/** Ручка записи проекта. */
const save = ({ keys, user = 'anna', deal = '1', title = 'акт', by = uploads, prepare }: Attempt) =>
  by.write(eventOf(user), 'contract', {
    target: deal,
    body: { keys, title },
    ...(prepare && { prepare }),
    save: async (tx, files) =>
      tx
        .insert(records)
        .values(files.map((file) => ({ ...file, deal, title })))
        .returning({ id: records.id, name: records.name, type: records.type, size: records.size }),
  })

const recorded = () => database.db.select().from(records).orderBy(records.id)
const waiting = async () => {
  const rows = await database.client<Array<{ key: string }>>`select key from nuxt_stack_uploads.tickets order by key`
  return rows.map(({ key }) => key)
}
/** Билеты этих файлов выданы столько часов назад. */
const age = (hours: number, keys: string[]) => database.client`
  update nuxt_stack_uploads.tickets set expires_at = expires_at - make_interval(mins => ${hours * 60})
  where key in ${database.client(keys)}`
const isStored = async (key: string) => (await storage.head(key)) !== null

/** What the package logger warned about while `work` ran. */
async function warningsOf(work: () => Promise<unknown>): Promise<string> {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await work()
    return JSON.stringify(warn.mock.calls)
  } finally {
    warn.mockRestore()
  }
}

/** Отказ ручки: статус, код, слова. */
async function refusalOf(work: Promise<unknown>) {
  try {
    await work
  } catch (error) {
    if (!(error instanceof HTTPError)) throw error
    const { code } = (error.data ?? {}) as { code?: string }
    return { status: error.status, code, message: error.message }
  }
  throw new Error('ожидали отказ')
}

const LOST = {
  status: 422,
  code: 'UPLOAD_NOT_FOUND',
  message: 'Файл уже сохранён или ждал дольше суток. Обновите страницу и, если его там нет, загрузите ещё раз',
}

describe('билет', () => {
  test('ключ — в каталоге цели, с расширением файла; HEIC — без него: его перекодируют под тем же ключом', async () => {
    const issue = (name: string, type: string) =>
      uploads.issue(eventOf('anna'), 'note', { target: '7', file: { name, type, size: 10 } })
    const keys = await Promise.all(
      [
        ['Смета.v2.xlsx', 'application/x'],
        ['без расширения', ''],
        ['IMG_1.HEIC', ''],
        ['a.png/../../x', ''],
      ].map(async ([name, type]) => (await issue(name!, type!)).key),
    )

    const uuid = '[0-9a-f-]{36}'
    expect(keys[0]).toMatch(new RegExp(`^${root}/notes-7/${uuid}\\.xlsx$`, 'u'))
    for (const key of keys.slice(1)) expect(key).toMatch(new RegExp(`^${root}/notes-7/${uuid}$`, 'u'))
    const [heic] = await database.client`select type from nuxt_stack_uploads.tickets where name = 'IMG_1.HEIC'`
    expect(heic!.type).toBe('image/heic')
  })

  test.each<[string, unknown, string]>([
    ['больше предела', { name: 'a.pdf', type: 'application/pdf', size: 1024 * 1024 + 1 }, 'Файл «a.pdf» больше 1 МБ'],
    ['пустой', { name: 'a.pdf', type: 'application/pdf', size: 0 }, 'Файл «a.pdf» пустой'],
    [
      'не тот тип',
      { name: 'a.exe', type: 'application/x', size: 1 },
      'Файл «a.exe» не подходит: нужен PDF, JPG или PNG',
    ],
    ['размер строкой', { name: 'a.pdf', type: 'application/pdf', size: '1' }, 'Не названы имя, размер или тип файла'],
    ['не объект', 'a.pdf', 'Не названы имя, размер или тип файла'],
    ['a negative size', { name: 'a.pdf', type: 'application/pdf', size: -1 }, 'Не названы имя, размер или тип файла'],
  ])('%s — отказ словами, билета нет', async (_name, file, message) => {
    const refusal = await refusalOf(uploads.issue(eventOf('anna'), 'contract', { target: '1', file }))

    expect(refusal.message).toBe(message)
    expect(refusal.status).toBeWithin(400, 500)
    expect(await waiting()).toEqual([])
  })

  test('a type that neither a signed header nor a column can carry becomes plain bytes', async () => {
    const types = ['text/\r\nx-a: 1', 'application/p\u0000df', 'тип/файла', `application/${'x'.repeat(300)}`]

    const tickets = await Promise.all(
      types.map((type) => uploads.issue(eventOf('anna'), 'note', { target: '7', file: { name: 'a', type, size: 1 } })),
    )

    expect(tickets.map(({ headers }) => headers['Content-Type'])).toEqual(types.map(() => 'application/octet-stream'))
  })

  test('подпись держит размер и тип: другой файл хранилище не примет, и записать нечего', async () => {
    const { pdf } = SAMPLES
    const issue = () => uploads.issue(eventOf('anna'), 'contract', { target: '1', file: facts(pdf) })
    const [longer, page] = [await issue(), await issue()]

    expect(await putBy(longer, new Uint8Array([...pdf.body, 0]))).toBeWithin(400, 500)
    expect(await putBy(page, pdf.body, { 'Content-Type': 'text/html' })).toBeWithin(400, 500)

    expect(await refusalOf(save({ keys: [longer.key] }))).toEqual({
      status: 422,
      code: 'UPLOAD_NOT_FOUND',
      message: 'Файл «договор № 7.pdf» не дошёл до хранилища, загрузите его ещё раз',
    })
    expect(await recorded()).toEqual([])
  })
})

describe('запись', () => {
  test('файлы пачки записаны в порядке ключей, билеты потрачены; тип — по содержимому, а не по имени', async () => {
    const renamed = { ...SAMPLES.png, name: 'на самом деле PNG.jpg', type: 'image/jpeg' }
    const keys = [await put(SAMPLES.pdf), await put(renamed)]

    const answer = await save({ keys })

    expect(answer).toEqual([
      { id: 1, name: 'договор № 7.pdf', type: 'application/pdf', size: SAMPLES.pdf.body.byteLength },
      { id: 2, name: 'на самом деле PNG.jpg', type: 'image/png', size: SAMPLES.png.body.byteLength },
    ])
    expect((await recorded()).map(({ key }) => key)).toEqual(keys)
    expect(await waiting()).toEqual([])
  })

  test.each<[string, (key: string) => Partial<Attempt>]>([
    ['чужой ключ', () => ({ user: 'boris' })],
    ['ключ другой сделки', () => ({ deal: '2' })],
    ['выдуманный ключ', (key) => ({ keys: [`${key}x`] })],
    ['тот же ключ дважды', (key) => ({ keys: [key, key] })],
  ])('%s — отказ, в базе ни строки, а билет цел', async (_name, change) => {
    const key = await put(SAMPLES.pdf)

    expect(await refusalOf(save({ keys: [key], ...change(key) }))).toEqual(LOST)

    expect(await recorded()).toEqual([])
    expect(await waiting()).toEqual([key])
    expect(await save({ keys: [key] })).toHaveLength(1)
  })

  test('ключ, выданный под другое, и просроченный — тот же отказ', async () => {
    const note = await put(SAMPLES.pdf, { purpose: 'note' })
    const old = await put(SAMPLES.pdf)
    await age(24, [old])

    expect(await refusalOf(save({ keys: [note] }))).toEqual(LOST)
    expect(await refusalOf(save({ keys: [old] }))).toEqual(LOST)
    expect(await recorded()).toEqual([])
  })

  test('просроченный, пока его готовили, не записывается: уборка могла уже взяться за файл', async () => {
    const key = await put(SAMPLES.pdf)

    expect(await refusalOf(save({ keys: [key], prepare: () => age(24, [key]) }))).toEqual(LOST)
    expect(await recorded()).toEqual([])
  })

  test('цель не названа — отказ, а не «любая»', async () => {
    const key = await put(SAMPLES.pdf)
    for (const target of ['', undefined as unknown as string]) {
      const event = eventOf('anna')
      await expect(uploads.issue(event, 'contract', { target, file: facts(SAMPLES.pdf) })).rejects.toThrow('не названо')
      await expect(
        uploads.write(event, 'contract', { target, body: { keys: [key] }, save: async () => 'записано' }),
      ).rejects.toThrow('не названо')
      await expect(uploads.release(database.db, 'contract', { target, files: [key] })).rejects.toThrow('не названо')
    }
    expect(await waiting()).toEqual([key])
  })

  test('пачка — всё или ничего: один файл не дошёл, другой ждёт следующей попытки', async () => {
    const loaded = await put(SAMPLES.pdf)
    const missing = await uploads.issue(eventOf('anna'), 'contract', { target: '1', file: facts(SAMPLES.png) })

    expect((await refusalOf(save({ keys: [loaded, missing.key] }))).message).toContain('«фото.png» не дошёл')
    expect(await recorded()).toEqual([])
    expect(await save({ keys: [loaded] })).toHaveLength(1)
  })

  test.each<[string, Sample, string]>([
    ['страница под именем фото', SAMPLES.html, 'Файл «фото.jpg» повреждён или это не PDF, JPG или PNG'],
    ['нули под именем PDF', SAMPLES.zeros, 'Файл «договор.pdf» повреждён или это не PDF, JPG или PNG'],
  ])('%s — отказ словами', async (_name, sample, message) => {
    const key = await put(sample)

    expect(await refusalOf(save({ keys: [key] }))).toEqual({ status: 422, code: 'VALIDATION_ERROR', message })
    expect(await recorded()).toEqual([])
  })

  test('правило без форматов содержимого не сверяет', async () => {
    const key = await put(SAMPLES.html, { purpose: 'note' })

    const files = await uploads.write(eventOf('anna'), 'note', {
      target: '1',
      body: { keys: [key] },
      save: async (_tx, loaded) => loaded,
    })
    expect(files).toEqual([{ key, ...facts(SAMPLES.html) }])
  })

  test('транзакция откатилась — записи нет, а файл ждёт: следующая попытка его запишет', async () => {
    const key = await put(SAMPLES.pdf)
    const failed = uploads.write(eventOf('anna'), 'contract', {
      target: '1',
      body: { keys: [key] },
      async save(tx, files) {
        await tx.insert(records).values(files.map((file) => ({ ...file, deal: '1', title: 'пропадёт' })))
        throw new Error('соседняя вставка упала')
      },
    })

    await expect(failed).rejects.toThrow('соседняя вставка упала')
    expect(await recorded()).toEqual([])
    expect(await waiting()).toEqual([key])
    expect(await save({ keys: [key] })).toHaveLength(1)
  })

  test('хранилище не отвечает — 502 словами, билет цел', async () => {
    const key = await put(SAMPLES.pdf)

    expect(
      await refusalOf(save({ keys: [key], by: open(database.db, openStorage('private', '127.0.0.1:1')) })),
    ).toEqual({
      status: 502,
      code: undefined,
      message: 'Хранилище временно недоступно, попробуйте ещё раз',
    })
    expect(await waiting()).toEqual([key])
  })

  test('без файлов — обычная запись', async () => {
    const saved = await uploads.write(eventOf('anna'), 'contract', {
      target: '1',
      body: { keys: [], text: 'без вложений' },
      save: async (tx, files) => {
        const [row] = await tx.execute<{ now: string }>(sql`select 'есть' as now`)
        return { files, row }
      },
    })
    expect(saved).toEqual({ files: [], row: { now: 'есть' } })
  })
})

describe('повтор', () => {
  /** Другой под: свой пул, своя память. */
  async function onOtherPod<T>(work: (pod: ReturnType<typeof open>) => Promise<T>, url = database.url): Promise<T> {
    const client = postgres(url, { max: 3, prepare: false, onnotice: () => {} })
    try {
      return await work(open(drizzle({ client })))
    } finally {
      await client.end({ timeout: 5 })
    }
  }

  test('тот же запрос после ответа получает его же, второй записи нет — и на другом поде', async () => {
    const keys = [await put(SAMPLES.pdf)]
    const first = await save({ keys })

    expect(await save({ keys })).toEqual(first)
    expect(await onOtherPod((by) => save({ keys, by }))).toEqual(first)
    expect(await recorded()).toHaveLength(1)
  })

  test('два одинаковых запроса разом — одна запись и один ответ', async () => {
    const keys = [await put(SAMPLES.pdf), await put(SAMPLES.png)]

    const [first, ...repeats] = await onOtherPod((by) =>
      Promise.all([save({ keys }), save({ keys, by }), save({ keys })]),
    )

    expect(repeats).toEqual([first, first])
    expect(await recorded()).toHaveLength(2)
  })

  test('подготовка повтора сорвалась, пока первая попытка всё записала, — ответ первой, а не отказ', async () => {
    const keys = [await put(SAMPLES.pdf)]
    const gate = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const repeat = save({
      keys,
      async prepare() {
        started.resolve()
        await gate.promise
        throw new Error('фото не прошло проверку')
      },
    })
    await started.promise
    const first = await save({ keys })
    gate.resolve()

    expect(await repeat).toEqual(first)
    expect(await recorded()).toHaveLength(1)
  })

  test('связь с базой оборвалась на COMMIT — повтор получает записанное', async () => {
    const keys = [await put(SAMPLES.pdf)]
    const cut = await openCommitCut(database.url)
    try {
      await onOtherPod(async (by) => {
        cut.arm()
        await expect(save({ keys, by })).rejects.toThrow()
        expect(await recorded()).toHaveLength(1)
        expect(await save({ keys, by })).toMatchObject([{ id: 1 }])
      }, cut.url)
    } finally {
      await cut.stop()
    }
    expect(await recorded()).toHaveLength(1)
  })

  test('те же файлы с другим текстом — отказ словами: молча вернуть прежний ответ значило бы потерять правку', async () => {
    const keys = [await put(SAMPLES.pdf)]
    await save({ keys, title: 'акт' })

    expect(await refusalOf(save({ keys, title: 'акт приёмки' }))).toEqual({
      status: 409,
      code: 'CONFLICT',
      message: 'Эти файлы уже сохранены. Обновите страницу, чтобы увидеть, с чем',
    })
    expect((await recorded()).map(({ title }) => title)).toEqual(['акт'])
  })

  test('записанный файл в другой пачке — отказ; чужому человеку ответ записи не достаётся', async () => {
    const keys = [await put(SAMPLES.pdf), await put(SAMPLES.png)]
    await save({ keys })

    expect(await refusalOf(save({ keys: keys.slice(0, 1) }))).toEqual(LOST)
    expect(await refusalOf(save({ keys, user: 'boris' }))).toEqual(LOST)
    expect(await recorded()).toHaveLength(2)
  })
})

describe('удаление и уборка', () => {
  test('файлы удалённой записи уходят со следующей уборкой, а откат удаления их не трогает', async () => {
    const keys = [await put(SAMPLES.pdf), await put(SAMPLES.png)]
    await save({ keys })
    /* В базе у проектов лежит и ключ, и публичный адрес. */
    const files = [keys[0]!, storage.publicUrl(keys[1]!), null, undefined]
    const remove = (isBroken: boolean) =>
      database.db.transaction(async (tx) => {
        await tx.delete(records)
        await uploads.release(tx, 'contract', { target: '1', files })
        if (isBroken) throw new Error('удаление сорвалось')
      })

    await expect(remove(true)).rejects.toThrow('удаление сорвалось')
    expect(await waiting()).toEqual([])
    await remove(false)
    expect(await waiting()).toEqual(keys.toSorted())
    /* Билет уже просрочен: записать удалённое нельзя. */
    await database.client`truncate nuxt_stack_operations.operations`
    expect(await refusalOf(save({ keys }))).toEqual(LOST)

    expect(await uploads.collect()).toEqual({ deleted: 2 })
    expect(await Promise.all(keys.map(isStored))).toEqual([false, false])
    expect(await waiting()).toEqual([])
  })

  test('адрес из чужого каталога, чужого бакета и соседней сделки файла не удалит', async () => {
    const other = await put(SAMPLES.pdf, { deal: '12' })
    await save({ keys: [other], deal: '12' })
    const files = [
      other,
      storage.publicUrl(other),
      `${root}/deals/1/files/../../12/files/${other.split('/').at(-1)!}`,
      storage.publicUrl(other).replace('http://', 'http://other.'),
      '',
    ]

    await uploads.release(database.db, 'contract', { target: '1', files })

    expect(await waiting()).toEqual([])
  })

  test('one file named twice in a release, by key and by address, is released once', async () => {
    const key = await put(SAMPLES.pdf)
    await save({ keys: [key] })

    const warned = await warningsOf(() =>
      database.db.transaction((tx) =>
        uploads.release(tx, 'contract', { target: '1', files: [key, storage.publicUrl(key), key] }),
      ),
    )

    expect(await waiting()).toEqual([key])
    expect(warned).toBe('[]')
  })

  test('release takes files of the former folders of its target and never of a neighbouring one', async () => {
    const former = open(database.db, storage, { formerFolders: (deal) => [`${root}/deals/${deal}`] })
    const [mine, theirs] = [`${root}/deals/1/scan.pdf`, `${root}/deals/12/scan.pdf`]
    await Promise.all([mine, theirs].map((key) => storage.put({ key, body: SAMPLES.pdf.body })))

    const warned = await warningsOf(() =>
      former.release(database.db, 'contract', { target: '1', files: [storage.publicUrl(mine), theirs] }),
    )

    expect(await waiting()).toEqual([mine])
    expect(warned).toContain(theirs)
    expect(warned).not.toContain(mine)
    expect(await former.collect()).toEqual({ deleted: 1 })
    expect(await Promise.all([mine, theirs].map(isStored))).toEqual([false, true])
  })

  test('a file outside the folders of the purpose stays in the storage and is named in the log', async () => {
    const outside = `${root}/deals/1/scan.pdf`

    const warned = await warningsOf(() =>
      uploads.release(database.db, 'contract', { target: '1', files: [outside, null, ''] }),
    )

    expect(await waiting()).toEqual([])
    expect(warned).toContain(outside)
  })

  test('a release of more files than one statement can carry goes through', async () => {
    const files = Array.from({ length: 9_000 }, (_, index) => `${root}/deals/1/files/${index}.pdf`)

    await database.db.transaction((tx) => uploads.release(tx, 'contract', { target: '1', files }))

    expect(await waiting()).toHaveLength(9_000)
  })

  test('a ticket of a purpose this build does not know neither fails the clean-up nor goes unnoticed', async () => {
    const [good, foreign] = await putMany<[string, string]>(2)
    await age(26, [good, foreign])
    await database.client`update nuxt_stack_uploads.tickets set purpose = 'former' where key = ${foreign}`

    const warned = await warningsOf(async () => expect(await uploads.collect()).toEqual({ deleted: 1 }))

    expect(await Promise.all([good, foreign].map(isStored))).toEqual([false, true])
    expect(await waiting()).toEqual([foreign])
    expect(warned).toContain('former')
  })

  test('уборка берёт просроченное больше часа назад; живой билет и записанный файл остаются', async () => {
    const [alive, justExpired, old, saved] = await putMany<[string, string, string, string]>(4)
    await save({ keys: [saved] })
    await age(24.5, [justExpired])
    await age(25.5, [old])

    expect(await uploads.collect()).toEqual({ deleted: 1 })

    expect(await Promise.all([alive, justExpired, old, saved].map(isStored))).toEqual([true, true, false, true])
    expect(await waiting()).toEqual([alive, justExpired].toSorted())
  })

  test('убита на полпути — следующая заканчивает, и ни одного файла без следа не остаётся', async () => {
    const old = await putMany(12)
    const saved = await put(SAMPLES.pdf)
    await save({ keys: [saved] })
    await age(26, old)

    const killed = Bun.spawn(['bun', join(import.meta.dir, 'crash.ts'), database.url, root], { stderr: 'inherit' })
    await killed.exited
    expect(killed.signalCode).toBe('SIGKILL')
    const stored = await Promise.all(old.map(isStored))
    expect(stored).toContain(false)
    /* У каждого оставшегося файла есть строка. */
    const rows = await waiting()
    expect(old.filter((key, index) => stored[index] && !rows.includes(key))).toEqual([])

    await uploads.collect()

    expect(await Promise.all(old.map(isStored))).toEqual(old.map(() => false))
    expect(await waiting()).toEqual([])
    expect(await isStored(saved)).toBe(true)
  })

  test('производное уходит раньше файла; не ушло — файл и строка ждут, остальных это не держит, а причина названа', async () => {
    const [good, stuck, foreign] = await putMany<[string, string, string]>(3)
    await age(26, [good, stuck, foreign])
    await database.client`update nuxt_stack_uploads.tickets set purpose = 'из соседней сборки' where key = ${foreign}`
    const seen = new Map<string, boolean>()
    const { collect } = open(database.db, storage, {
      async onDelete(key) {
        seen.set(key, await isStored(key))
        if (key === stuck) throw new Error('превью не удалилось')
      },
    })

    await expect(collect()).rejects.toThrow('уборка загрузок: не удалось 1 из 2')

    expect(Object.fromEntries(seen)).toEqual({ [good]: true, [stuck]: true })
    expect(await Promise.all([good, stuck, foreign].map(isStored))).toEqual([false, true, true])
    expect(await waiting()).toEqual([stuck, foreign].toSorted())
  })
})

describe('сверка', () => {
  test('называет записи без файла и файлы без записи; свежее и ждущее уборки — не расхождение; ничего не меняет', async () => {
    const own = await putMany<[string, string, string, string, string, string]>(6)
    const [saved, lost, forgotten, expired, overdue, fresh] = own
    const note = await put(SAMPLES.pdf, { purpose: 'note' })
    await storage.delete(lost)
    const spent = database.client([saved, lost, forgotten, note, fresh])
    await database.client`delete from nuxt_stack_uploads.tickets where key in ${spent}`
    await age(25, [expired])
    await age(30, [overdue])
    /* Бакет, где всё, кроме одного файла, лежит третьи сутки. */
    const aged: Storage = {
      ...storage,
      async list(options) {
        const page = await storage.list(options)
        const lastModified = new Date(Date.now() - 72 * 3_600_000)
        const objects = page.objects.map((object) => (object.key === fresh ? object : { ...object, lastModified }))
        return { ...page, objects }
      },
    }
    const state = async () => [await waiting(), (await storage.list({ prefix: `${root}/` })).objects.length]
    const before = await state()

    const found = await open(database.db, aged).audit([
      storage.publicUrl(saved),
      lost,
      'https://other.example.com/files/a.pdf',
    ])

    expect(found.lost).toEqual([lost])
    /* Рядом лежат файлы соседних тестов. */
    expect(found.orphans.filter((key) => [...own, note].includes(key)).toSorted()).toEqual(
      [forgotten, note, overdue].toSorted(),
    )
    expect(await state()).toEqual(before)
  })
})

test('поды под своей ролью грузят, пишут, удаляют и убирают, а шаг мигратора на готовой схеме повторяется без вреда', async () => {
  const role = `${new URL(database.url).pathname.slice(1)}_app`
  await database.client.unsafe(`drop owned by "${role}"`).catch(() => undefined)
  await database.client.unsafe(`drop role if exists "${role}"`)
  await database.client.unsafe(`create role "${role}"`)
  const client = postgres(database.url, { max: 1, prepare: false, onnotice: () => {} })
  try {
    await uploadsSchema({ appRole: role }).run(database.client, () => undefined)
    await client.unsafe(`set role "${role}"`)
    const pod = open(drizzle({ client }))
    const event = eventOf('anna')
    const ticket = await pod.issue(event, 'contract', { target: '1', file: facts(SAMPLES.pdf) })
    await putBy(ticket, SAMPLES.pdf.body)
    const files = [ticket.key]
    const body = { keys: files }
    expect(await pod.write(event, 'contract', { target: '1', body, save: async () => 'записано' })).toBe('записано')
    await pod.release(drizzle({ client }), 'contract', { target: '1', files })
    await pod.release(drizzle({ client }), 'contract', { target: '1', files })
    expect(await pod.collect()).toEqual({ deleted: 1 })
    await expect(client`truncate nuxt_stack_uploads.tickets`).rejects.toThrow('permission denied')
  } finally {
    await client.end()
    await database.client.unsafe(`drop owned by "${role}"`)
    await database.client.unsafe(`drop role "${role}"`)
  }
})
