import { createAssetRotation } from '../storage/assets/index.ts'
import { createStorage, storageConfigFromEnv } from '../storage/index.ts'

const DEFAULT_CONCURRENCY = 8

/**
 * Заливает чанки сборки в бакет CDN. Шаг выкатки стоит до helm: упавшая заливка останавливает её, и поды не отдадут HTML со ссылками на
 * чанки, которых в бакете ещё нет. Всегда полная заливка: повторная обновляет дату живых чанков, по ней ротация отличает мёртвые.
 * Рабочий каталог — `.output`.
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
  if (files === 0) throw new Error('В ./public нет ни одного чанка: запускайте из каталога .output собранного проекта')
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
  console.log(`[publish-assets] файлов ${files}, ${(bytes / 1e6).toFixed(1)} МБ за ${seconds} с`)
}

if (import.meta.main) await publishAssets()
