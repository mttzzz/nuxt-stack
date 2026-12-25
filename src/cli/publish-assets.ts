import { createAssetRotation } from '../storage/assets/index.ts'
import { createStorage, storageConfigFromEnv } from '../storage/index.ts'

const DEFAULT_CONCURRENCY = 8

/**
 * Uploads the build chunks to the CDN bucket. The rollout step runs before helm: a failed upload stops the
 * rollout, so pods won't serve HTML linking to chunks that are not yet in the bucket. Always a full upload:
 * re-uploading refreshes the date of live chunks, and rotation uses it to tell dead ones apart.
 * The working directory is `.output`.
 */
export async function publishAssets(): Promise<void> {
  const storage = createStorage(() => storageConfigFromEnv(), { acl: 'public-read' })
  if (!storage.isConfigured()) {
    console.log('[publish-assets] бакет не задан — пропуск')
    return
  }
  const startedAt = performance.now()
  const concurrency = Number(process.env.PUBLISH_CONCURRENCY) || DEFAULT_CONCURRENCY
  const { files, bytes } = await createAssetRotation(storage, { concurrency }).publish()
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
  console.log(`[publish-assets] файлов ${files}, ${(bytes / 1e6).toFixed(1)} МБ за ${seconds} с`)
}

if (import.meta.main) await publishAssets()
