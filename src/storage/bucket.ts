import { Buffer } from 'node:buffer'

import type { S3Client } from 'bun'

import type { Credentials } from './credentials.ts'
import { StorageError, StorageObjectTooLargeError } from './errors.ts'
import { encodeKey, type Method, presignRequest, signRequest } from './sigv4.ts'

/* Bucket operations, each a single attempt. The listing is parsed by Bun.S3Client, everything else goes
   through our own SigV4: there the exact set of headers and the response status matter. */

export type StorageAcl = 'public-read' | 'private'

export interface StoredObject {
  size: number
  contentType: string | null
  /** What the bytes in the bucket are compressed with (`br`); `null` means they are stored as is. */
  contentEncoding: string | null
  /** `null` means the storage sent no date: the age is unknown and must not be used to judge the object. */
  lastModified: Date | null
}

export interface StoragePage {
  objects: { key: string; lastModified: Date | null }[]
  /** Token of the next page; absent means this is the last page. */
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

/* Bun's fetch has only its own socket idle limit, 300 s: a hung connection would hold the user's request for all that time. */
const TIMEOUT_MS = 30_000
const PUT_TIMEOUT_MS = 60_000

/* A line break in the value of a signed header would shift the lines of the canonical request. */
const CONTROL_CHARACTER = /\p{Cc}/u

export type Bucket = ReturnType<typeof openBucket>

export function openBucket(credentials: Credentials) {
  /* Bun itself resends an idempotent request that hit a closed keep-alive connection: no retry is needed here. */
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
      /* The ceiling is checked before the body is read, and without Content-Length as the data arrives:
         a large object must not end up in memory. */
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

    /** Bumps LastModified by copying the object onto itself. DO Spaces accepts this only with REPLACE,
     *  so the type, compression and Cache-Control are set anew, and the ACL explicitly: the copy does not
     *  inherit it, and a public object would become private. */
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

    /** A missing key is not an error. */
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

    /** The signature pins the size, type and ACL. A value the browser cannot send is an immediate TypeError, not a 403 on its side. */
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
        /* ACL goes in a header: DO Spaces ignores the URL parameter, and the object would stay private. */
        headers: { 'content-length': String(size), 'content-type': contentType, 'x-amz-acl': acl },
      })
    },
  }
}

/* fetch rejects a body over shared memory, and the Buffer type doesn't rule it out. A plain buffer goes without a copy. */
function transferable(body: Uint8Array): Uint8Array<ArrayBuffer> {
  return isPlain(body) ? body : new Uint8Array(body)
}

function isPlain(body: Uint8Array): body is Uint8Array<ArrayBuffer> {
  return body.buffer instanceof ArrayBuffer
}

/* A copy operation that fails midway comes back as 200 with `<Error>` in the body. */
async function assertOk(response: Response, operation: string): Promise<void> {
  const body = await response.text()
  if (!response.ok || body.includes('<Error>')) throw new StorageError(response.status, body, operation)
}

function parseDate(raw: string | null | undefined): Date | null {
  const date = new Date(raw ?? '')
  return Number.isNaN(date.getTime()) ? null : date
}

/* With `virtualHostedStyle` and a custom endpoint, Bun ignores the `bucket` option: the bucket is already in the URL. */
function listingOptions({ bucket, host, key, secret, region, pathStyle }: Credentials) {
  const access = { accessKeyId: key, secretAccessKey: secret, region }
  return pathStyle
    ? { endpoint: `http://${host}`, virtualHostedStyle: false, bucket, ...access }
    : { endpoint: `https://${bucket}.${host}`, virtualHostedStyle: true, ...access }
}
