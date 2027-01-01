import { isConnectionClosed, isNotConnected, retryOnFreshConnection } from '../net/index.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { clipHtml, escapeHtml } from './html.ts'
import { mayWrite } from './reach.ts'

/* SENDING TO TELEGRAM. The token is in the request address, and Bun puts the address into the `path`
   field of its errors: they don't get out, `BotApiError` without the address is thrown instead.
   Only `info` is logged here: whether a failure deserves a Sentry issue is decided by the caller —
   `send` returns the outcome. */

const logger = createLogger('telegram')

export interface BotApiFailure {
  /** `error_code` of the Telegram response. */
  status?: number | undefined
  description?: string | undefined
  /** Seconds from `parameters.retry_after` on 429. */
  retryAfter?: number | undefined
  /** Network error code (`ECONNRESET`, `ECONNREFUSED`): `isConnectionClosed` from `/net` recognizes a dropped connection by it.
   *  `NOT_DEPLOYED`: nothing was asked of Telegram. */
  code?: string | undefined
}

/** Failure of a Bot API method. Without `status` there was no response: whether the request arrived is unknown. */
export class BotApiError extends Error {
  override name = 'BotApiError'
  readonly status: number | undefined
  readonly description: string | undefined
  readonly retryAfter: number | undefined
  readonly code: string | undefined

  constructor(message: string, { status, description, retryAfter, code }: BotApiFailure) {
    super(message)
    this.status = status
    this.description = description
    this.retryAfter = retryAfter
    this.code = code
  }
}

/* Response of any Bot API method. */
interface BotApiAnswer {
  ok?: boolean
  result?: unknown
  error_code?: number
  description?: string
  parameters?: { retry_after?: number }
}

/* `getUpdates` is none: it takes the updates away from the server that serves the bot. Telegram reads the names in any case. */
const READS = /^get(?!updates$)[a-z]+$/iu

/**
 * POST of a Bot API method: returns `result`, throws `BotApiError` on any failure. A process that is not deployed only
 * reads (`get…`): anything else is refused with `code: 'NOT_DEPLOYED'` before a request. `budgetMs` is a single
 * deadline for both attempts and for reading the response. There is one retry, on a new connection,
 * and only if the connection failed before the response; after the deadline there is no retry —
 * the message may have been sent.
 */
export async function callBotApi(
  token: string,
  method: string,
  body: Record<string, unknown>,
  { budgetMs }: { budgetMs: number },
): Promise<unknown> {
  if (!READS.test(method) && !mayWrite()) {
    throw new BotApiError(`Telegram ${method}: не отправлено, сервер не развёрнут (isDeployed)`, {
      code: 'NOT_DEPLOYED',
    })
  }
  const hide = (text: string): string => (token === '' ? text : text.replaceAll(token, '<token>'))
  const signal = AbortSignal.timeout(budgetMs)
  const json = JSON.stringify(body)

  let response: Response | undefined
  /* The gateway in front of the Bot API answers with `null` as well as with a page. */
  let answer: BotApiAnswer | null | undefined
  try {
    response = await retryOnFreshConnection(
      ({ fresh }) =>
        fetch(`https://api.telegram.org/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: json,
          signal,
          ...(fresh ? { keepalive: false } : {}),
        }),
      { budgetMs, retryError: (error) => isConnectionClosed(error) || isNotConnected(error) },
    )
    answer = await response.json()
  } catch (error) {
    if (signal.aborted) {
      throw new BotApiError(`Telegram ${method}: нет ответа за ${budgetMs} мс`, { status: response?.status })
    }
    if (response === undefined) {
      const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined
      throw new BotApiError(`Telegram ${method}: ${hide(error instanceof Error ? error.message : String(error))}`, {
        code,
      })
    }
    /* There is a response, but it failed to parse: a gateway page or a break in the middle of the body. */
  }

  if (answer?.ok === true) return answer.result
  const status = answer?.error_code ?? response.status
  /* In a markup parsing error Telegram quotes a tag from the text itself (`Unsupported start tag "…"`), and the text
     may contain a login code. */
  const description = answer?.description && hide(answer.description.replaceAll(/"[^"]*"/gu, '"…"'))
  throw new BotApiError(`Telegram ${method}: ${status} ${description ?? 'ответ не от Bot API'}`, {
    status,
    description,
    retryAfter: answer?.parameters?.retry_after,
  })
}

export interface TelegramSettings {
  token: string | undefined
  /** Nuxt casts a numeric chat id from the environment to a number. */
  chatId: string | number | undefined
}

export type TelegramSendResult = { status: 'sent' | 'skipped' } | { status: 'failed'; reason: string }

export interface Telegram {
  /** A message with HTML markup to the chat from the settings; clipped if longer than 4096 characters. Does not throw. */
  send: (html: string) => Promise<TelegramSendResult>
  /** Substitutions in `send`. */
  escape: (text: string) => string
}

/* An empty token is the normal state of a lane and a test stand: one line per process, not per message. */
let skipLogged = false

/** `settings` is read on every send. `budgetMs` is the deadline for one send, retry included. */
export function createTelegram(
  settings: () => TelegramSettings,
  { budgetMs = 10_000 }: { budgetMs?: number } = {},
): Telegram {
  return {
    escape: escapeHtml,
    async send(html) {
      try {
        const { token, chatId } = settings()
        if (!token || !chatId) {
          if (!skipLogged) logger.info('токен бота или chat id пуст: сообщения не отправляются')
          skipLogged = true
          return { status: 'skipped' }
        }
        if (!mayWrite()) return { status: 'skipped' }
        await callBotApi(
          token,
          'sendMessage',
          { chat_id: chatId, text: clipHtml(html), parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
          { budgetMs },
        )
        return { status: 'sent' }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        logger.info(`сообщение не отправлено: ${reason}`)
        return { status: 'failed', reason }
      }
    },
  }
}
