import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

import type { Storage } from '../index.ts'
import { forEachPooled, settlePooled } from '../pooled.ts'
import { createPatience } from './patience.ts'
import { ASSETS_PREFIXES, isPublishableAsset, type PlannedAsset, planAssetUpload } from './plan.ts'

export { ASSETS_PREFIXES, type PlannedAsset, planAssetUpload } from './plan.ts'

/* BUILD CHUNKS ACCUMULATE IN THE BUCKET: a tab with old HTML finds its files on the CDN after a rollout. A chunk counts as live by
   its modification date: every upload (`publish`) refreshes it, and between rollouts `mark` does; `sweep` deletes what nobody has
   touched for a long time. */

const DAY_MS = 86_400_000

/* The mark is refreshed long before the deletion deadline: failed `mark` passes have two weeks left to retry. */
const REFRESH_AFTER_MS = 15 * DAY_MS
const DELETE_AFTER_MS = 30 * DAY_MS

/* The CDN serves chunks without a signature, even if the other files in the bucket are private. */
const ACL = 'public-read'

export interface AssetRotationOptions {
  /** The build's public directory relative to the working one: the server and the upload are run from `.output`. */
  publicDir?: string
  /** How many files are processed concurrently. */
  concurrency?: number
}

const SKIPPED = { skipped: true } as const

interface LocalAsset extends PlannedAsset {
  /** A copy compressed by the build (`<file>.br`) lies next to it: it is what goes to the bucket under the file's name. */
  isEncoded: boolean
}

export interface AssetRotation {
  /** Uploads all build files, even unchanged ones: this is the "live" mark. Call before the rollout: while the chunks are not in the
   *  bucket, the new build's HTML must not be served. `bytes` is how much was sent, with compression. */
  publish: () => Promise<{ files: number; bytes: number }>
  /** Puts the live build's missing chunks back into the bucket and refreshes the mark on old ones. The pass does not abort on an
   *  error, but ends with it: `sweep` would eventually delete a chunk that was not refreshed. */
  mark: () => Promise<{ put: number; touched: number; fresh: number } | typeof SKIPPED>
  /** Deletes from the build prefixes whatever has not been refreshed for 30 days. An object with no date stays: its age is unknown. */
  sweep: () => Promise<{ scanned: number; deleted: number } | typeof SKIPPED>
}

/** Chunk publishing and rotation. `mark` and `sweep` are ready-made schedule handlers: without storage they return `{ skipped: true }`. */
export function createAssetRotation(
  storage: Pick<Storage, 'isConfigured' | 'head' | 'put' | 'touch' | 'list' | 'deleteMany'>,
  { publicDir = './public', concurrency = 8 }: AssetRotationOptions = {},
): AssetRotation {
  /* An empty list always means the wrong directory: a build does have chunks. A silent `mark` would refresh nothing, and in a month
     `sweep` would delete the live ones. */
  async function listAssets(): Promise<LocalAsset[]> {
    const entries = await readdir(publicDir, { withFileTypes: true, recursive: true })
    const files = new Set(
      entries.filter((entry) => entry.isFile()).map((entry) => relative(publicDir, join(entry.parentPath, entry.name))),
    )
    const assets = Array.from(files)
      .filter(isPublishableAsset)
      .map((path) => ({ ...planAssetUpload(path), isEncoded: files.has(`${path}.br`) }))
    if (assets.length === 0) {
      throw new Error(`в ${publicDir} нет ни одного чанка: запускайте из каталога .output собранного проекта`)
    }
    return assets
  }

  /* The CDN compresses on the fly and more weakly than the build managed to. Nobody here lacks `br` support:
     Nuxt pages need import maps, and a browser that has them always accepts `br` over https. */
  async function upload({ isEncoded, ...asset }: LocalAsset): Promise<number> {
    const body = await readFile(join(publicDir, isEncoded ? `${asset.key}.br` : asset.key))
    const contentEncoding = isEncoded ? 'br' : undefined
    await storage.put({ ...asset, body, contentEncoding, acl: ACL, contentDisposition: null })
    return body.byteLength
  }

  async function sweepPrefix(prefix: string, after?: string): Promise<{ scanned: number; deleted: number }> {
    const { objects, next } = await storage.list({ prefix, after })
    /* The bucket also holds user files, and deletion is irreversible, so the prefix is checked once more. */
    const expired = objects.filter(
      ({ key, lastModified }) =>
        key.startsWith(prefix) && lastModified !== null && isOlder(lastModified, DELETE_AFTER_MS),
    )
    let deleted = 0
    await settlePooled('удаление старых чанков', expired, concurrency, async ({ key }) => {
      /* During the pass an upload or `mark` could have refreshed the chunk: it is live again. */
      const stored = await storage.head(key)
      if (stored === null || stored.lastModified === null || !isOlder(stored.lastModified, DELETE_AFTER_MS)) return
      await storage.deleteMany([key])
      deleted += 1
    })
    const rest = next === undefined ? { scanned: 0, deleted: 0 } : await sweepPrefix(prefix, next)
    return { scanned: objects.length + rest.scanned, deleted: deleted + rest.deleted }
  }

  return {
    async publish() {
      const assets = await listAssets()
      const whenConnected = createPatience()
      let bytes = 0
      await forEachPooled(assets, concurrency, async (asset) => {
        const size = await whenConnected(() => upload(asset))
        bytes += size
      })
      return { files: assets.length, bytes }
    },

    async mark() {
      if (!storage.isConfigured()) return SKIPPED
      const assets = await listAssets()
      const counts = { put: 0, touched: 0, fresh: 0 }
      await settlePooled('обновление чанков', assets, concurrency, async (asset) => {
        const stored = await storage.head(asset.key)
        if (stored === null) {
          await upload(asset)
          counts.put += 1
        } else if (stored.lastModified === null || isOlder(stored.lastModified, REFRESH_AFTER_MS)) {
          const { key, contentType, cacheControl } = asset
          /* The compression is named by the object itself, not by our directory: the bytes remain those
             the previous rollout uploaded, and it may not have compressed them. */
          const contentEncoding = stored.contentEncoding ?? undefined
          await storage.touch({ key, contentType, contentEncoding, cacheControl, acl: ACL })
          counts.touched += 1
        } else {
          counts.fresh += 1
        }
      })
      return counts
    },

    async sweep() {
      if (!storage.isConfigured()) return SKIPPED
      const results = await Promise.all(ASSETS_PREFIXES.map((prefix) => sweepPrefix(prefix)))
      return {
        scanned: results.reduce((sum, { scanned }) => sum + scanned, 0),
        deleted: results.reduce((sum, { deleted }) => sum + deleted, 0),
      }
    },
  }
}

function isOlder(date: Date, ageMs: number): boolean {
  return Date.now() - date.getTime() > ageMs
}
