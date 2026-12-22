import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual } from 'node:crypto'

import { defineHandler } from 'nitro'

import { escapeHtml } from '../../telegram/html.ts'
import { createLogger } from '../runtime/logger.ts'

/* ВЕБХУК АЛЕРТОВ SENTRY (Internal Integration). Адрес публичный, его сканируют боты: отказ — тихий статус без `throw`, иначе
   каждый такой запрос стал бы issue. `defineHandler` из nitro, а не `nuxt/server`: тот подменяет `event.req` прокси, через
   которую `waitUntil` бросает. */

export interface SentryAlertSettings {
  /** Client Secret интеграции; пуст — 503. */
  secret: string | undefined
  /** Имя проекта в первой строке сообщения. */
  title: string
  /** Отправляет HTML-сообщение; обрезка до предела Telegram и выбор адресата — его дело. */
  send: (html: string) => Promise<unknown>
}

/* Настоящие тела — до двух сотен КБ. */
const MAX_BODY_BYTES = 1024 * 1024

const logger = createLogger('sentry-alerts')

interface AlertPayload {
  action?: string
  data?: {
    event?: { title?: string; message?: string; culprit?: string; location?: string; web_url?: string }
    issue?: { title?: string; culprit?: string; shortId?: string; web_url?: string; permalink?: string | null }
  }
}

/* У тела по частям заголовка длины нет, поэтому байты считаем и сами. Не `assertBodySize` из h3: он подменяет `event.req`
   прокси, через которую `waitUntil` бросает. */
async function readBody(request: Request): Promise<Buffer | undefined> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

function isSignedBy(body: Buffer, secret: string, signature: string): boolean {
  const expected = Buffer.from(createHmac('sha256', secret).update(body).digest('hex'))
  const given = Buffer.from(signature)
  /* `timingSafeEqual` на разной длине бросает, а длина подписи — не секрет. */
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function formatAlert(title: string, { data }: AlertPayload): string {
  const { event, issue } = data ?? {}
  const error = event?.title ?? event?.message ?? issue?.title ?? 'Unknown error'
  const culprit = event?.culprit ?? event?.location ?? issue?.culprit
  const url = event?.web_url ?? issue?.web_url ?? issue?.permalink
  const lines = [`🔴 <b>${escapeHtml(title)}</b>`, '', `<b>${escapeHtml(error)}</b>`]
  if (culprit) lines.push(`<code>${escapeHtml(culprit)}</code>`)
  if (url) lines.push('', `🔗 <a href="${escapeHtml(url)}">Открыть в Sentry</a>`)
  else if (issue?.shortId) lines.push(escapeHtml(issue.shortId))
  return lines.join('\n')
}

/** Ручка `server/api/*.post.ts`. `settings` читается на каждом запросе. */
export function defineSentryAlertHandler(settings: () => SentryAlertSettings) {
  return defineHandler(async (event) => {
    const { secret, title, send } = settings()
    const refuse = (status: number): null => {
      event.res.status = status
      return null
    }

    if (!secret) return refuse(503)
    const signature = event.req.headers.get('sentry-hook-signature')
    if (signature === null) return refuse(401)
    const body = await readBody(event.req)
    if (body === undefined) return refuse(413)
    if (body.length === 0) return refuse(400)
    if (!isSignedBy(body, secret, signature)) return refuse(401)

    /* Ненужное событие принято, а не отвергнуто: на отказ Sentry слала бы его снова. */
    const resource = event.req.headers.get('sentry-hook-resource')
    if (resource !== 'event_alert' && resource !== 'issue') return { ok: true, skipped: resource }

    const payload: AlertPayload = JSON.parse(body.toString('utf8'))
    /* Вид `issue` приходит на каждую смену состояния, а поломка — только новая и вернувшаяся (`unresolved`: регресс или
       эскалация). Закрытие, архив и назначение — не тревога. */
    if (resource === 'issue' && payload.action !== 'created' && payload.action !== 'unresolved') {
      return { ok: true, skipped: `issue.${payload.action}` }
    }
    const html = formatAlert(title, payload)
    /* Sentry рвёт вебхук через пару секунд и считает доставку неудачной, поэтому отвечаем сразу, а отправка идёт следом. */
    const sending = (async () => send(html))().catch((error: unknown) => {
      logger.info(`алерт не отправлен: ${error instanceof Error ? error.message : String(error)}`)
    })
    try {
      event.waitUntil(sending)
    } catch {
      /* Middleware проекта на `nuxt/server` подменил `event.req` прокси. Отправка идёт и так, только выключение пода её не
         дождётся. */
    }
    return { ok: true }
  })
}
