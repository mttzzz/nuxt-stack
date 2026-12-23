import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

import type { Storage } from '../index.ts'
import { forEachPooled, settlePooled } from '../pooled.ts'
import { createPatience } from './patience.ts'
import { ASSETS_PREFIXES, isPublishableAsset, type PlannedAsset, planAssetUpload } from './plan.ts'

export { ASSETS_PREFIXES, type PlannedAsset, planAssetUpload } from './plan.ts'

/* ЧАНКИ СБОРОК НАКАПЛИВАЮТСЯ В БАКЕТЕ: вкладка со старым HTML после выкатки находит свои файлы на CDN. Живым чанк считается по
   дате изменения: её обновляет каждая заливка (`publish`), а между выкатками — `mark`; `sweep` удаляет то, чего давно никто не
   трогал. */

const DAY_MS = 86_400_000

/* Отметка обновляется задолго до срока удаления: неудачным проходам `mark` остаётся две недели на повтор. */
const REFRESH_AFTER_MS = 15 * DAY_MS
const DELETE_AFTER_MS = 30 * DAY_MS

/* Чанки CDN отдаёт без подписи, даже если остальные файлы бакета закрыты. */
const ACL = 'public-read'

export interface AssetRotationOptions {
  /** Публичный каталог сборки относительно рабочего: сервер и заливка запускаются из `.output`. */
  publicDir?: string
  /** Сколько файлов идёт одновременно. */
  concurrency?: number
}

const SKIPPED = { skipped: true } as const

export interface AssetRotation {
  /** Заливает все файлы сборки, даже неизменные: это и есть отметка «живой». Звать до выкатки: пока чанков нет в бакете, HTML
   *  новой сборки отдавать нельзя. */
  publish: () => Promise<{ files: number; bytes: number }>
  /** Возвращает в бакет пропавшие чанки живой сборки и обновляет отметку старым. Проход не обрывается на ошибке, но
   *  заканчивается ею: необновлённый чанк в итоге удалил бы `sweep`. */
  mark: () => Promise<{ put: number; touched: number; fresh: number } | typeof SKIPPED>
  /** Удаляет из префиксов сборки то, что не обновлялось 30 дней. Объект без даты остаётся: его возраст неизвестен. */
  sweep: () => Promise<{ scanned: number; deleted: number } | typeof SKIPPED>
}

/** Публикация и ротация чанков. `mark` и `sweep` — готовые обработчики расписаний: без хранилища отвечают `{ skipped: true }`. */
export function createAssetRotation(
  storage: Pick<Storage, 'isConfigured' | 'head' | 'put' | 'touch' | 'list' | 'deleteMany'>,
  { publicDir = './public', concurrency = 8 }: AssetRotationOptions = {},
): AssetRotation {
  /* Пустой список — всегда чужой каталог: в сборке чанки есть. Молчаливый `mark` ничего бы не обновил, и через месяц `sweep` удалил бы
     живые. */
  async function listAssets(): Promise<PlannedAsset[]> {
    const entries = await readdir(publicDir, { withFileTypes: true, recursive: true })
    const assets = entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(publicDir, join(entry.parentPath, entry.name)))
      .filter(isPublishableAsset)
      .map(planAssetUpload)
    if (assets.length === 0) {
      throw new Error(`в ${publicDir} нет ни одного чанка: запускайте из каталога .output собранного проекта`)
    }
    return assets
  }

  async function upload(asset: PlannedAsset): Promise<number> {
    const body = await readFile(join(publicDir, asset.key))
    await storage.put({ ...asset, body, acl: ACL, contentDisposition: null })
    return body.byteLength
  }

  async function sweepPrefix(prefix: string, after?: string): Promise<{ scanned: number; deleted: number }> {
    const { objects, next } = await storage.list({ prefix, after })
    /* В бакете живут и файлы пользователей, а удаление необратимо, поэтому префикс сверяется ещё раз. */
    const expired = objects.filter(
      ({ key, lastModified }) =>
        key.startsWith(prefix) && lastModified !== null && isOlder(lastModified, DELETE_AFTER_MS),
    )
    let deleted = 0
    await settlePooled('удаление старых чанков', expired, concurrency, async ({ key }) => {
      /* Пока шёл проход, чанк могли обновить заливка или `mark`: он снова живой. */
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
          await storage.touch({ ...asset, acl: ACL })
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
