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
  /** ACL of new objects: `public-read` if links to them are opened without a signature. */
  acl: StorageAcl
  /** Error for the user instead of a storage failure: an S3 code means nothing to them.
   *  The failure itself is passed as the argument, for `cause`. */
  unavailable?: (cause: unknown) => Error
}

/** What the browser needs for a direct upload: a PUT to `uploadUrl` with exactly these headers. */
export interface UploadTicket {
  key: string
  uploadUrl: string
  headers: Record<string, string>
}

export interface Storage {
  /** The bucket is set and is not `dummy` (builds and tests without storage). */
  isConfigured: () => boolean
  /** The key is as is, not encoded. */
  publicUrl: (key: string) => string
  /** Object key by its public URL; `null` means the URL is not from this bucket.
   *  It doesn't say whose file it is: check a URL from the browser with `keyUnder`. */
  keyOf: (url: string) => string | null
  /** The same, but only for a file inside a directory: `keyUnder('avatars/7', url)`. A URL sent by the browser is checked on write: it is
   *  later used for deletion, and someone else's URL would erase someone else's file. */
  keyUnder: (directory: string, url: string) => string | null
  /** `null`: there is no object. */
  head: (key: string) => Promise<StoredObject | null>
  /** The whole object into memory, at most `maxBytes`, otherwise `StorageObjectTooLargeError`. `null`: there is no object. */
  read: (key: string, maxBytes: number) => Promise<Buffer | null>
  /** Writes the object and returns its public URL. Without `contentDisposition` sets `inline` with the file name from the key, `null`
   *  sets nothing. `contentEncoding` is what `body` is already compressed with (`br`): the browser decompresses it itself. */
  put: (object: {
    key: string
    body: Uint8Array
    contentType?: string
    contentEncoding?: string
    cacheControl?: string
    contentDisposition?: string | null
    acl?: StorageAcl
  }) => Promise<string>
  /** Updates LastModified without uploading the bytes. Type, compression and Cache-Control are set anew: for a compressed object pass
   *  `contentEncoding` from `head`, otherwise the browser gets it still compressed. */
  touch: (object: {
    key: string
    contentType: string
    contentEncoding?: string
    cacheControl: string
    acl?: StorageAcl
  }) => Promise<void>
  /** A missing key is not an error. */
  delete: (key: string) => Promise<void>
  /** A failure on one key does not abandon the rest: there is one error for all, at the end. */
  deleteMany: (keys: readonly string[]) => Promise<void>
  /** A listing page; to get the next one, pass this page's `next` value as `after`. */
  list: (options: { prefix: string; after?: string }) => Promise<StoragePage>
  /** A URL for direct upload by the browser, bypassing the server. Size, type and ACL are locked by the signature: the storage rejects a
   *  different file. The lifetime (15 minutes by default) is until the upload starts, not until it ends. */
  presignUpload: (object: {
    key: string
    contentType: string
    size: number
    acl?: StorageAcl
    expiresIn?: number
  }) => UploadTicket
  /** A read URL, for 15 minutes by default. `contentDisposition` is a forced response header: the public URL
   *  does not force a download. */
  presignRead: (key: string, options?: { expiresIn?: number; contentDisposition?: string }) => string
}

const PRESIGN_SECONDS = 15 * 60
const DELETE_CONCURRENCY = 16

/** File storage: DO Spaces, and RustFS in the lane. The config is read on first access, so a module using it loads even where
 *  there is no storage; the error names the unset variables. On 5xx and network failures a request is tried up to three times. */
export function createStorage(config: () => StorageConfig, { acl, unavailable }: StorageOptions): Storage {
  let opened: Bucket | undefined
  const bucket = (): Bucket => (opened ??= openBucket(credentialsOf(config())))

  async function request<T>(operation: (bucket: Bucket) => Promise<T>): Promise<T> {
    /* Outside `try`: a configuration error is not a storage failure, it is not retried or hidden behind "temporarily unavailable". */
    const target = bucket()
    try {
      return await withRetry(() => operation(target))
    } catch (error) {
      if (unavailable === undefined || error instanceof StorageObjectTooLargeError) throw error
      throw unavailable(error)
    }
  }

  /* Only the characters at which a URL gets cut off or is read differently. The browser encodes the rest
     itself, and the URLs already issued are stored in databases, and the same key must give the same URL
     as before. */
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
          /* An empty string also means "unknown": that is how `type` arrives for some browser files. */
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
    presignUpload({ key, contentType, size, acl: objectAcl = acl, expiresIn = PRESIGN_SECONDS }) {
      const uploadUrl = bucket().presignPut({ key, contentType, size, acl: objectAcl, expiresIn })
      return { key, uploadUrl, headers: { 'Content-Type': contentType, 'x-amz-acl': objectAcl } }
    },
    presignRead: (key, { expiresIn = PRESIGN_SECONDS, contentDisposition } = {}) =>
      bucket().presignGet(key, { expiresIn, contentDisposition }),
  }
}

function inlineName(key: string): string {
  return `inline; filename="${encodeURIComponent(key.slice(key.lastIndexOf('/') + 1))}"`
}

/* The address is parsed as a URL, not sliced as a string: `?x=1`, `%61` and `/./` are the same object, and it has one key. Parsing does not
   collapse ".." inside `%2F`, and whose file it is gets checked by the start of the key, so such a key is not ours. */
function relativeTo(base: string, url: string): string | null {
  const root = URL.parse(base)
  const parsed = URL.parse(url)
  if (root === null || parsed?.origin !== root.origin || !parsed.pathname.startsWith(root.pathname)) return null
  try {
    const key = decodeURIComponent(parsed.pathname.slice(root.pathname.length))
    return key === '' || key.split('/').includes('..') ? null : key
  } catch {
    /* Broken percent sequence: there is no such object. */
    return null
  }
}
