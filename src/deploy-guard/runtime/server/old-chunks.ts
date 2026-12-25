import { defineHandler, useRuntimeConfig } from 'nuxt/server'

import { type FreshAttempt, retryOnFreshConnection } from '../../../net/index.ts'
import { createLogger } from '../../../sentry/runtime/logger.ts'
import { isPublishableAsset, planAssetUpload } from '../../../storage/assets/plan.ts'
import { StorageError } from '../../../storage/errors.ts'

/* A chunk of a previous build. A tab opened before a rollout requests a file that is no longer in the image but is in the bucket: every
   rollout publishes its files there. With a CDN, a tab arrives here after an automatic retry: it could not reach the CDN and gets
   everything from the server (./origin-retry.ts), so the server fetches the file itself instead of redirecting to the same place. A
   request gets here only if Nitro static serving did not find the file (../../old-chunks.ts). */

/* How long the browser waits for the bucket, including the retry. */
const ANSWER_BUDGET_MS = 5_000
const OUTAGE_LOG_PAUSE_MS = 10 * 60_000

/* The same bucket holds users' files. A segment does not start with a dot, and the allowed character set has no percent sign: neither `..`
   nor an encoded slash reaches the bucket. */
const SAFE_KEY = /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/u

const logger = createLogger('deploy-guard')
let loggedAt = Number.NEGATIVE_INFINITY

/* A tab requests dozens of chunks in one go: a bucket failure is one warning, not a Sentry event for each. */
function reportOutage(error: unknown): void {
  const now = performance.now()
  if (now - loggedAt < OUTAGE_LOG_PAUSE_MS) return
  loggedAt = now
  logger.warn(`бакет не отдаёт чанки прошлых сборок — ${String(error)}`)
}

/* The chunks are public, so the request is unsigned and the pod needs no storage keys. */
async function ask(url: string, method: string, { fresh, leftMs }: FreshAttempt): Promise<Response> {
  /* The deadline covers the time up to the response headers: a slow network takes as long as it needs for the body. */
  const abort = new AbortController()
  const timer = setTimeout(() => {
    abort.abort(new Error(`нет ответа за ${String(leftMs)} мс`))
  }, leftMs)
  try {
    const response = await fetch(url, { method, keepalive: !fresh, signal: abort.signal })
    /* 403 is how a bucket with a closed file listing reports a missing file. */
    if (response.ok || response.status === 404 || response.status === 403) return response
    throw new StorageError(response.status, await response.text(), 'GetObject')
  } finally {
    clearTimeout(timer)
  }
}

/* A response, not an exception: Nitro would send a thrown error to Sentry. A refusal is not cached:
   the file will appear with the next rollout. */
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
  /* The headers are our own, as at upload time: object metadata is not exposed. */
  const { contentType, cacheControl } = planAssetUpload(key)
  return new Response(found.body, { headers: { 'content-type': contentType, 'cache-control': cacheControl } })
})
