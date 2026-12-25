import { Buffer } from 'node:buffer'

import type { S3Client } from 'bun'

import type { Credentials } from './credentials.ts'
import { StorageError, StorageObjectTooLargeError } from './errors.ts'
import { encodeKey, type Method, presignRequest, signRequest } from './sigv4.ts'

/* Операции с бакетом, каждая — одна попытка. Листинг разбирает Bun.S3Client, остальное идёт своим SigV4: там важны точный набор
   заголовков и статус ответа. */

export type StorageAcl = 'public-read' | 'private'

export interface StoredObject {
  size: number
  contentType: string | null
  /** Чем сжаты байты в бакете (`br`); `null` — лежат как есть. */
  contentEncoding: string | null
  /** `null` — хранилище не прислало дату: возраст неизвестен, и судить по нему нельзя. */
  lastModified: Date | null
}

export interface StoragePage {
  objects: { key: string; lastModified: Date | null }[]
  /** Токен следующей страницы; нет — страница последняя. */
  next?: string
}

export interface PutObject {
  key: string
  body: Uint8Array
  contentType: string
  contentEncoding?: string
  acl: StorageAcl
  contentDisposition?: string
  cacheControl?: string
}

/* У fetch в Bun свой предел только по простою сокета, 300 с: зависшее соединение держало бы запрос пользователя всё это время. */
const TIMEOUT_MS = 30_000
const PUT_TIMEOUT_MS = 60_000

/* Перевод строки в значении подписанного заголовка сдвинул бы строки канонического запроса. */
const CONTROL_CHARACTER = /\p{Cc}/u

export type Bucket = ReturnType<typeof openBucket>

export function openBucket(credentials: Credentials) {
  /* Идемпотентный запрос, попавший на закрытое keep-alive соединение, Bun переотправляет сам: повтор здесь не нужен. */
  function send(
    method: Method,
    key: string,
    options: { headers?: Record<string, string>; body?: Uint8Array; signal?: AbortSignal } = {},
  ): Promise<Response> {
    const { headers, body, signal = AbortSignal.timeout(TIMEOUT_MS) } = options
    const signed = signRequest(credentials, { method, key, headers, body })
    return fetch(signed.url, { method, headers: signed.headers, body: body && transferable(body), signal })
  }

  let listing: S3Client | undefined

  return {
    async head(key: string): Promise<StoredObject | null> {
      const response = await send('HEAD', key)
      if (response.status === 404) return null
      if (!response.ok) throw new StorageError(response.status, '', 'HeadObject')
      return {
        size: Number(response.headers.get('content-length') ?? 0),
        contentType: response.headers.get('content-type'),
        contentEncoding: response.headers.get('content-encoding'),
        lastModified: parseDate(response.headers.get('last-modified')),
      }
    },

    async read(key: string, maxBytes: number): Promise<Buffer | null> {
      const abort = new AbortController()
      const response = await send('GET', key, {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      })
      if (!response.ok) {
        const error = new StorageError(response.status, await response.text(), 'GetObject')
        if (response.status === 404 && error.name !== 'NoSuchBucket') return null
        throw error
      }
      /* Потолок проверяется до чтения тела, а без Content-Length — по мере прихода: большой объект не должен лечь в память. */
      const declared = Number(response.headers.get('content-length') ?? 0)
      const chunks: Uint8Array[] = []
      let total = 0
      if (declared <= maxBytes) {
        for await (const chunk of response.body ?? []) {
          total += chunk.byteLength
          if (total > maxBytes) break
          chunks.push(chunk)
        }
      }
      if (declared > maxBytes || total > maxBytes) {
        abort.abort()
        throw new StorageObjectTooLargeError(key, maxBytes)
      }
      return Buffer.concat(chunks, total)
    },

    async put(object: PutObject): Promise<void> {
      const { key, body, contentType, contentEncoding, acl, contentDisposition, cacheControl } = object
      const response = await send('PUT', key, {
        headers: {
          'content-type': contentType,
          'x-amz-acl': acl,
          ...(contentEncoding === undefined ? {} : { 'content-encoding': contentEncoding }),
          ...(contentDisposition === undefined ? {} : { 'content-disposition': contentDisposition }),
          ...(cacheControl === undefined ? {} : { 'cache-control': cacheControl }),
        },
        body,
        signal: AbortSignal.timeout(PUT_TIMEOUT_MS),
      })
      await assertOk(response, 'PutObject')
    },

    /** Поднимает LastModified копией объекта на себя. DO Spaces принимает её только с REPLACE, поэтому тип, сжатие и Cache-Control
     *  задаются заново, а ACL — явно: копия его не наследует, и публичный объект стал бы закрытым. */
    async touch(
      object: Pick<PutObject, 'key' | 'contentType' | 'contentEncoding' | 'acl'> & { cacheControl: string },
    ): Promise<void> {
      const response = await send('PUT', object.key, {
        headers: {
          'x-amz-copy-source': `/${credentials.bucket}/${encodeKey(object.key)}`,
          'x-amz-metadata-directive': 'REPLACE',
          'content-type': object.contentType,
          ...(object.contentEncoding === undefined ? {} : { 'content-encoding': object.contentEncoding }),
          'cache-control': object.cacheControl,
          'x-amz-acl': object.acl,
        },
      })
      await assertOk(response, 'CopyObject')
    },

    /** Отсутствующий ключ — не ошибка. */
    async delete(key: string): Promise<void> {
      await assertOk(await send('DELETE', key), 'DeleteObject')
    },

    async list({ prefix, after }: { prefix: string; after?: string }): Promise<StoragePage> {
      listing ??= new Bun.S3Client(listingOptions(credentials))
      const page = await listing.list({ prefix, continuationToken: after })
      return {
        objects: (page.contents ?? []).map(({ key, lastModified }) => ({ key, lastModified: parseDate(lastModified) })),
        next: page.isTruncated ? page.nextContinuationToken : undefined,
      }
    },

    presignGet(key: string, options: { expiresIn: number; contentDisposition?: string }): string {
      const { expiresIn, contentDisposition } = options
      return presignRequest(credentials, {
        method: 'GET',
        key,
        expiresIn,
        query: contentDisposition === undefined ? {} : { 'response-content-disposition': contentDisposition },
      })
    },

    /** Подпись закрепляет размер, тип и ACL. Значение, которое браузер не сможет прислать, — TypeError сразу, а не 403 у него. */
    presignPut(object: { key: string; contentType: string; size: number; acl: StorageAcl; expiresIn: number }): string {
      const { key, contentType, size, acl, expiresIn } = object
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new TypeError(`размер загружаемого файла — целое число байт, получено ${String(size)}`)
      }
      if (CONTROL_CHARACTER.test(contentType)) {
        throw new TypeError('в типе загружаемого файла управляющий символ')
      }
      return presignRequest(credentials, {
        method: 'PUT',
        key,
        expiresIn,
        /* ACL — заголовком: параметр адреса DO Spaces игнорирует, и объект остался бы закрытым. */
        headers: { 'content-length': String(size), 'content-type': contentType, 'x-amz-acl': acl },
      })
    },
  }
}

/* fetch не берёт тело над разделяемой памятью, а тип Buffer её не исключает. Обычный буфер уходит без копии. */
function transferable(body: Uint8Array): Uint8Array<ArrayBuffer> {
  return isPlain(body) ? body : new Uint8Array(body)
}

function isPlain(body: Uint8Array): body is Uint8Array<ArrayBuffer> {
  return body.buffer instanceof ArrayBuffer
}

/* Копия, сорвавшаяся посреди работы, приходит с 200 и `<Error>` в теле. */
async function assertOk(response: Response, operation: string): Promise<void> {
  const body = await response.text()
  if (!response.ok || body.includes('<Error>')) throw new StorageError(response.status, body, operation)
}

function parseDate(raw: string | null | undefined): Date | null {
  const date = new Date(raw ?? '')
  return Number.isNaN(date.getTime()) ? null : date
}

/* С `virtualHostedStyle` и своим endpoint опцию `bucket` Bun игнорирует: бакет уже в адресе. */
function listingOptions({ bucket, host, key, secret, region, pathStyle }: Credentials) {
  const access = { accessKeyId: key, secretAccessKey: secret, region }
  return pathStyle
    ? { endpoint: `http://${host}`, virtualHostedStyle: false, bucket, ...access }
    : { endpoint: `https://${bucket}.${host}`, virtualHostedStyle: true, ...access }
}
