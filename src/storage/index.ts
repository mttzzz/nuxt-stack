import type { Buffer } from 'node:buffer'

import { type Bucket, openBucket, type StorageAcl, type StoragePage, type StoredObject } from './bucket.ts'
import { credentialsOf, publicBaseUrl, type StorageConfig } from './credentials.ts'
import { StorageObjectTooLargeError } from './errors.ts'
import { settlePooled } from './pooled.ts'
import { withRetry } from './retry.ts'

export type { StorageAcl, StoragePage, StoredObject } from './bucket.ts'
export { type StorageConfig, storageConfigFromEnv } from './credentials.ts'
export { StorageError, StorageObjectTooLargeError } from './errors.ts'

export interface StorageOptions {
  /** ACL новых объектов: `public-read`, если ссылки на них открывают без подписи. */
  acl: StorageAcl
  /** Ошибка для пользователя вместо сбоя хранилища: код S3 ему ни о чём не скажет. Сам сбой приходит аргументом — для `cause`. */
  unavailable?: (cause: unknown) => Error
}

/** Что браузеру нужно для прямой загрузки: PUT на `uploadUrl` ровно с этими заголовками. */
export interface UploadTicket {
  key: string
  uploadUrl: string
  headers: Record<string, string>
}

export interface Storage {
  /** Бакет задан и не `dummy` (сборки и тесты без хранилища). */
  isConfigured: () => boolean
  /** Ключ — как есть, не закодированный. */
  publicUrl: (key: string) => string
  /** Ключ объекта по его публичному адресу; `null` — адрес не из этого бакета. Чей это файл, не говорит: адрес от браузера сверяйте
   *  `keyUnder`. */
  keyOf: (url: string) => string | null
  /** То же, но только для файла внутри каталога: `keyUnder('avatars/7', url)`. Адрес, который прислал браузер, сверяют при записи: потом по
   *  нему удаляют, и чужой адрес стёр бы чужой файл. */
  keyUnder: (directory: string, url: string) => string | null
  /** `null` — объекта нет. */
  head: (key: string) => Promise<StoredObject | null>
  /** Объект целиком в память, не больше `maxBytes`, иначе `StorageObjectTooLargeError`. `null` — объекта нет. */
  read: (key: string, maxBytes: number) => Promise<Buffer | null>
  /** Записывает объект и отдаёт его публичный адрес. Без `contentDisposition` ставит `inline` с именем файла из ключа, `null` —
   *  не ставит ничего. `contentEncoding` — чем уже сжато `body` (`br`): браузер распакует сам. */
  put: (object: {
    key: string
    body: Uint8Array
    contentType?: string
    contentEncoding?: string
    cacheControl?: string
    contentDisposition?: string | null
    acl?: StorageAcl
  }) => Promise<string>
  /** Обновляет LastModified, не заливая байты. Тип, сжатие и Cache-Control задаются заново: у сжатого объекта назовите `contentEncoding` из
   *  `head`, иначе браузер получит нераспакованное. */
  touch: (object: {
    key: string
    contentType: string
    contentEncoding?: string
    cacheControl: string
    acl?: StorageAcl
  }) => Promise<void>
  /** Отсутствующий ключ — не ошибка. */
  delete: (key: string) => Promise<void>
  /** Отказ на одном ключе не оставляет остальные: ошибка — одна на всех, в конце. */
  deleteMany: (keys: readonly string[]) => Promise<void>
  /** Страница листинга; следующую отдаёт `after` со значением `next` этой. */
  list: (options: { prefix: string; after?: string }) => Promise<StoragePage>
  /** Ссылка для прямой загрузки браузером, мимо сервера. Размер, тип и ACL закреплены подписью: другой файл хранилище отобьёт.
   *  Срок (по умолчанию 15 минут) — до начала загрузки, а не до её конца. */
  presignUpload: (object: { key: string; contentType: string; size: number; expiresIn?: number }) => UploadTicket
  /** Ссылка на чтение, по умолчанию на 15 минут. `contentDisposition` — принудительный заголовок ответа: публичный адрес
   *  скачивание не форсирует. */
  presignRead: (key: string, options?: { expiresIn?: number; contentDisposition?: string }) => string
}

const PRESIGN_SECONDS = 15 * 60
const DELETE_CONCURRENCY = 16

/** Хранилище файлов: DO Spaces, а в дорожке RustFS. Конфиг читается при первом обращении, поэтому модуль с ним грузится и там, где
 *  хранилища нет; ошибка называет незаданные переменные. На 5xx и сбоях сети запрос идёт до трёх раз. */
export function createStorage(config: () => StorageConfig, { acl, unavailable }: StorageOptions): Storage {
  let opened: Bucket | undefined
  const bucket = (): Bucket => (opened ??= openBucket(credentialsOf(config())))

  async function request<T>(operation: (bucket: Bucket) => Promise<T>): Promise<T> {
    /* Вне `try`: ошибка конфигурации — не сбой хранилища, её не повторяют и не прячут за «временно недоступно». */
    const target = bucket()
    try {
      return await withRetry(() => operation(target))
    } catch (error) {
      if (unavailable === undefined || error instanceof StorageObjectTooLargeError) throw error
      throw unavailable(error)
    }
  }

  /* Только знаки, на которых адрес обрывается или читается иначе. Остальные браузер кодирует сам, а выданные адреса уже лежат в базах, и
     прежний ключ обязан давать прежний. */
  const publicUrl = (key: string): string =>
    `${publicBaseUrl(config())}/${key.replaceAll(/[#%?\\]/gu, (char) => encodeURIComponent(char))}`
  const keyOf = (url: string): string | null => relativeTo(publicUrl(''), url)
  const remove = (key: string): Promise<void> => request((target) => target.delete(key))

  return {
    isConfigured() {
      const { doSpacesBucket } = config()
      return Boolean(doSpacesBucket) && doSpacesBucket !== 'dummy'
    },
    publicUrl,
    keyOf,
    keyUnder(directory, url) {
      const key = keyOf(url)
      return key?.startsWith(`${directory.replace(/\/$/u, '')}/`) === true ? key : null
    },
    head: (key) => request((target) => target.head(key)),
    read: (key, maxBytes) => request((target) => target.read(key, maxBytes)),
    async put({ key, contentType, contentDisposition = inlineName(key), acl: objectAcl = acl, ...object }) {
      await request((target) =>
        target.put({
          ...object,
          key,
          /* Пустая строка — тоже «неизвестно»: таким приходит `type` у части файлов браузера. */
          contentType: contentType || 'application/octet-stream',
          contentDisposition: contentDisposition ?? undefined,
          acl: objectAcl,
        }),
      )
      return publicUrl(key)
    },
    touch: ({ acl: objectAcl = acl, ...object }) => request((target) => target.touch({ ...object, acl: objectAcl })),
    delete: remove,
    deleteMany: (keys) => settlePooled('удаление объектов', keys, DELETE_CONCURRENCY, remove),
    list: (options) => request((target) => target.list(options)),
    presignUpload({ key, contentType, size, expiresIn = PRESIGN_SECONDS }) {
      const uploadUrl = bucket().presignPut({ key, contentType, size, acl, expiresIn })
      return { key, uploadUrl, headers: { 'Content-Type': contentType, 'x-amz-acl': acl } }
    },
    presignRead: (key, { expiresIn = PRESIGN_SECONDS, contentDisposition } = {}) =>
      bucket().presignGet(key, { expiresIn, contentDisposition }),
  }
}

function inlineName(key: string): string {
  return `inline; filename="${encodeURIComponent(key.slice(key.lastIndexOf('/') + 1))}"`
}

/* Адрес разбирается как URL, а не режется строкой: `?x=1`, `%61` и `/./` — тот же объект, и ключ у него один. «..» внутри `%2F`
   разбор не сворачивает, а по началу ключа проверяют, чей это файл, поэтому такой ключ — не наш. */
function relativeTo(base: string, url: string): string | null {
  const root = URL.parse(base)
  const parsed = URL.parse(url)
  if (root === null || parsed?.origin !== root.origin || !parsed.pathname.startsWith(root.pathname)) return null
  try {
    const key = decodeURIComponent(parsed.pathname.slice(root.pathname.length))
    return key === '' || key.split('/').includes('..') ? null : key
  } catch {
    /* Битая percent-последовательность: такого объекта нет. */
    return null
  }
}
