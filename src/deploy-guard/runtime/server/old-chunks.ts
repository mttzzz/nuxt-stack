import { defineHandler, useRuntimeConfig } from 'nuxt/server'

import { type FreshAttempt, retryOnFreshConnection } from '../../../net/index.ts'
import { createLogger } from '../../../sentry/runtime/logger.ts'
import { isPublishableAsset, planAssetUpload } from '../../../storage/assets/plan.ts'
import { StorageError } from '../../../storage/errors.ts'

/* Чанк прошлой сборки. Вкладка, открытая до выкатки, просит файл, которого в образе уже нет, а в бакете он есть: туда каждая выкатка
   публикует свои. С CDN сюда приходит вкладка после автоповтора: до CDN она не дотянулась и берёт всё у сервера (./origin-retry.ts), поэтому
   за файлом идёт сервер, а не перенаправление туда же. Запрос доходит, только если файла не нашла статика Nitro (../../old-chunks.ts). */

/* Сколько браузер ждёт бакет — вместе с повтором. */
const ANSWER_BUDGET_MS = 5_000
const OUTAGE_LOG_PAUSE_MS = 10 * 60_000

/* В том же бакете лежат файлы пользователей. Сегмент не начинается с точки, а процента в наборе нет: ни `..`, ни закодированный слэш до
   бакета не доходят. */
const SAFE_KEY = /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/u

const logger = createLogger('deploy-guard')
let loggedAt = Number.NEGATIVE_INFINITY

/* Вкладка просит десятки чанков разом: сбой бакета — одно предупреждение, а не по событию Sentry на каждый. */
function reportOutage(error: unknown): void {
  const now = performance.now()
  if (now - loggedAt < OUTAGE_LOG_PAUSE_MS) return
  loggedAt = now
  logger.warn(`бакет не отдаёт чанки прошлых сборок — ${String(error)}`)
}

/* Чанки публичны, поэтому запрос без подписи и ключей хранилища поду не нужно. */
async function ask(url: string, method: string, { fresh, leftMs }: FreshAttempt): Promise<Response> {
  /* Срок — до заголовков ответа: тело медленная сеть забирает сколько нужно. */
  const abort = new AbortController()
  const timer = setTimeout(() => {
    abort.abort(new Error(`нет ответа за ${String(leftMs)} мс`))
  }, leftMs)
  try {
    const response = await fetch(url, { method, keepalive: !fresh, signal: abort.signal })
    /* 403 — так о пропаже отвечает бакет, чей список файлов закрыт. */
    if (response.ok || response.status === 404 || response.status === 403) return response
    throw new StorageError(response.status, await response.text(), 'GetObject')
  } finally {
    clearTimeout(timer)
  }
}

/* Ответ, а не исключение: брошенную ошибку Nitro отдал бы в Sentry. Отказ не кешируется — файл появится со следующей выкаткой. */
function refuse(status: 404 | 502): Response {
  return new Response(null, { status, headers: { 'cache-control': 'no-store' } })
}

export default defineHandler(async ({ req, url }) => {
  const key = url.pathname.slice(1)
  if (!isPublishableAsset(key) || !SAFE_KEY.test(key)) return refuse(404)

  const { app, deployGuard } = useRuntimeConfig()
  const bucket = (deployGuard.oldChunksFrom || app.cdnURL).replace(/\/$/u, '')
  if (bucket === '') return refuse(404)
  let found: Response
  try {
    found = await retryOnFreshConnection((attempt) => ask(`${bucket}/${key}`, req.method, attempt), {
      budgetMs: ANSWER_BUDGET_MS,
      retryError: () => true,
    })
  } catch (error) {
    reportOutage(error)
    return refuse(502)
  }
  if (!found.ok) {
    void found.body?.cancel()
    return refuse(404)
  }
  /* Заголовки — свои, как при заливке: метаданные объекта наружу не идут. */
  const { contentType, cacheControl } = planAssetUpload(key)
  return new Response(found.body, { headers: { 'content-type': contentType, 'cache-control': cacheControl } })
})
