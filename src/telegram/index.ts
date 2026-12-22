import { isConnectionClosed, isNotConnected, retryOnFreshConnection } from '../net/index.ts'
import { createLogger } from '../sentry/runtime/logger.ts'
import { clipHtml, escapeHtml } from './html.ts'

/* ОТПРАВКА В TELEGRAM. Токен стоит в адресе запроса, а адрес Bun кладёт в поле `path` своих ошибок: наружу они не выходят,
   вместо них — `BotApiError` без адреса. Здесь пишется только `info`: `warn` и `error` — это issue в Sentry, а оно алертом
   вернулось бы в тот же Telegram, который и так не отвечает. */

const logger = createLogger('telegram')

export interface BotApiFailure {
  /** `error_code` ответа Telegram. */
  status?: number | undefined
  description?: string | undefined
  /** Секунды из `parameters.retry_after` при 429. */
  retryAfter?: number | undefined
  /** Код сетевой ошибки (`ECONNRESET`, `ECONNREFUSED`): по нему узнают обрыв `isConnectionClosed` из `/net`. */
  code?: string | undefined
}

/** Отказ метода Bot API. Без `status` ответа не было: дошёл ли запрос, неизвестно. */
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

/* Ответ любого метода Bot API. */
interface BotApiAnswer {
  ok?: boolean
  result?: unknown
  error_code?: number
  description?: string
  parameters?: { retry_after?: number }
}

/**
 * POST метода Bot API: отдаёт `result`, на любом отказе бросает `BotApiError`. `budgetMs` — один срок на обе попытки и чтение
 * ответа. Повтор один, на новом соединении, и только если соединение отказало раньше ответа; после срока повтора нет — сообщение
 * могло уйти.
 */
export async function callBotApi(
  token: string,
  method: string,
  body: Record<string, unknown>,
  { budgetMs }: { budgetMs: number },
): Promise<unknown> {
  const hide = (text: string): string => (token === '' ? text : text.replaceAll(token, '<token>'))
  const signal = AbortSignal.timeout(budgetMs)
  const json = JSON.stringify(body)

  let response: Response | undefined
  /* Шлюз перед Bot API отвечает и `null`, и страницей. */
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
    /* Ответ есть, но не разобрался: страница шлюза или обрыв посреди тела. */
  }

  if (answer?.ok === true) return answer.result
  const status = answer?.error_code ?? response.status
  /* В ошибке разбора разметки Telegram цитирует тег из самого текста (`Unsupported start tag "…"`), а в тексте бывает код
     входа. */
  const description = answer?.description && hide(answer.description.replaceAll(/"[^"]*"/gu, '"…"'))
  throw new BotApiError(`Telegram ${method}: ${status} ${description ?? 'ответ не от Bot API'}`, {
    status,
    description,
    retryAfter: answer?.parameters?.retry_after,
  })
}

export interface TelegramSettings {
  token: string | undefined
  /** Числовой chat id Nuxt приводит из окружения к числу. */
  chatId: string | number | undefined
}

export type TelegramSendResult = { status: 'sent' | 'skipped' } | { status: 'failed'; reason: string }

export interface Telegram {
  /** Сообщение с разметкой HTML в чат из настроек; длиннее 4096 знаков обрезается. Не бросает. */
  send: (html: string) => Promise<TelegramSendResult>
  /** Подстановки в `send`. */
  escape: (text: string) => string
}

/* Пустой токен — обычное состояние дорожки и стенда: одна строка на процесс, а не на каждое сообщение. */
let skipLogged = false

/** `settings` читается на каждой отправке. `budgetMs` — срок одной отправки вместе с повтором. */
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
