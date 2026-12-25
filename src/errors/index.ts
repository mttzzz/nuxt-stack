/* РАЗБОР СБОЯ ЗАПРОСА, общий для сервера и браузера: вид, слова нашего сервера и мог ли он выполнить запись. Пакет ничего не
   показывает сам: тост или текст на странице рисует проект. Без зависимостей: файл едет во вход приложения и грузится в `bun test`. */

import { type Fields, isFields } from './fields.ts'
import { rememberSaid } from './said.ts'

/** Коды проекта он дополняет сам: `declare module '@mttzzz/nuxt-stack/errors' { interface Register { errorCode: 'STALE_RECORD' } }`. */
export interface Register {}

type PackageCode =
  | 'ALREADY_EXISTS'
  | 'BAD_REQUEST'
  | 'BODY_TOO_LARGE'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'INTERNAL_ERROR'
  | 'NOT_FOUND'
  | 'OPERATION_DONE'
  | 'OPERATION_KEY_INVALID'
  | 'OPERATION_KEY_REUSED'
  | 'OPERATION_RUNNING'
  | 'OPERATION_UNKNOWN'
  | 'ROUTE_NOT_FOUND'
  | 'STALE_RECORD'
  | 'UNAUTHORIZED'
  | 'UPLOAD_NOT_FOUND'
  | 'VALIDATION_ERROR'

type KnownCode = Register extends { errorCode: infer Code extends string } ? Code | PackageCode : PackageCode

/** Открытая строка: известные коды — подсказка, а не запрет. */
export type AppErrorCode = KnownCode | (string & Record<never, never>)

export type AppErrorDetails = Record<string, unknown>

/** `data` тела отказа нашего сервера. */
export interface AppErrorData {
  code?: AppErrorCode
  details?: AppErrorDetails
  causeId?: string
}

export type FailureKind =
  /** Отменили сами: показывать нечего. */
  | 'aborted'
  /** Ответа нет или он не доехал целиком. */
  | 'network'
  /** Вышел срок. */
  | 'timeout'
  /** 502, 503, 504: шлюз или под, а также наш сервер, не получивший ответ дальше по цепочке. */
  | 'unavailable'
  /** 401. */
  | 'unauthorized'
  /** 403. */
  | 'forbidden'
  /** Прочие 4xx. */
  | 'rejected'
  /** Прочие 5xx. */
  | 'server'
  /** Ошибка своего кода: вызывающий обязан отправить её в Sentry. */
  | 'bug'

export interface Failure {
  kind: FailureKind
  /** Нет — ответа не было. */
  status?: number
  /** `data.code` тела, иначе `code` верхнего уровня (так отвечает Better Auth). */
  code?: AppErrorCode
  details?: AppErrorDetails
  /** Тело отказа как пришло. */
  data?: unknown
  /** Слова нашего сервера для человека. */
  text?: string
  /** Запись могла выполниться: POST остался без ответа или получил чужой 502–504. */
  isOutcomeUnknown: boolean
  /** Сети нет сейчас, в момент разбора: разбирайте ошибку один раз, а не на каждой отрисовке. */
  offline: boolean
  cause: unknown
}

/** Тело доехало, но не той формы (обрезанный JSON разбирается в строку без ошибки): тот же обрыв связи. */
export class MalformedResponseError extends TypeError {
  override name = 'MalformedResponseError'
}

/** Тексты `TypeError`, которыми браузеры обрывают запрос и чтение тела. */
export const NETWORK_ERROR_MESSAGES: readonly string[] = [
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource.',
  'The network connection was lost.',
  'The Internet connection appears to be offline.',
  'network error',
]

/* Хвост ` (host)` дописывает к тексту SDK Sentry. */
const HOST_SUFFIX = / \([^()\s]+\)$/u
const CYRILLIC = /[а-яё]/iu

function asFields(value: unknown): Fields | undefined {
  return isFields(value) ? value : undefined
}

function statusOf(error: Fields): number | undefined {
  const status = error.statusCode ?? error.status ?? asFields(error.response)?.status
  return typeof status === 'number' ? status : undefined
}

function kindOfStatus(status: number): FailureKind {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 502 || status === 503 || status === 504) return 'unavailable'
  if (status >= 500) return 'server'
  return status >= 400 ? 'rejected' : 'bug'
}

/* Отказ без статуса. Две формы на один сбой: `FetchError` от самого `fetch` и голое исключение чтения тела, которое ofetch не ловит. */
function kindWithoutStatus(error: unknown, fields: Fields): FailureKind {
  if (error instanceof MalformedResponseError) return 'network'
  /* Так vue-query отвечает тем, кто ждал отменённое им чтение. */
  if (fields.message === 'CancelledError') return 'aborted'
  if (fields.name === 'FetchError') {
    const cause = asFields(fields.cause)
    const signal = asFields(fields.options)?.signal
    const aborted = signal instanceof AbortSignal && signal.aborted
    const reason: unknown = aborted ? signal.reason : undefined
    /* В WebKit вышедший срок приходит причиной `AbortError`, и различает его только причина сигнала. */
    if (cause?.name === 'TimeoutError' || asFields(reason)?.name === 'TimeoutError') return 'timeout'
    return aborted && (cause?.name === 'AbortError' || fields.cause === reason) ? 'aborted' : 'network'
  }
  if (fields.name === 'TimeoutError') return 'timeout'
  /* Голый `AbortError` — это отмена посреди тела, а в Firefox и тело, оборвавшееся после 200. Сигнала в ошибке нет, а молчать о сбое
     хуже, чем сказать «нет связи» после своей отмены. У Bun на сервере обрыв тела — `TypeError` с кодом, а не с одним из этих текстов. */
  const isCut =
    fields.name === 'AbortError' ||
    (error instanceof TypeError &&
      (fields.code === 'ECONNRESET' || NETWORK_ERROR_MESSAGES.includes(error.message.replace(HOST_SUFFIX, ''))))
  return isCut ? 'network' : 'bug'
}

/* Мог ли сервер выполнить запись: ответа нет либо за него ответил шлюз. Свой 502 с текстом — исход известен: наш ответ узнаётся по
   телу, объекту со строкой `message`, а у шлюза это HTML или голый текст. */
function mayHaveRun({ kind, data }: Pick<Failure, 'kind' | 'data'>): boolean {
  if (kind === 'unavailable') return typeof asFields(data)?.message !== 'string'
  return kind === 'network' || kind === 'timeout' || kind === 'aborted'
}

const KINDS: Record<FailureKind, true> = {
  aborted: true,
  network: true,
  timeout: true,
  unavailable: true,
  unauthorized: true,
  forbidden: true,
  rejected: true,
  server: true,
  bug: true,
}

function isFailure(value: Fields): value is Fields & Failure {
  return (
    typeof value.kind === 'string' && Object.hasOwn(KINDS, value.kind) && typeof value.isOutcomeUnknown === 'boolean'
  )
}

/* `error.message` у zod — JSON-список всех issues: таким он приходит в `message` из `readValidatedBody` с функцией проверки и из
   `message: error.message`. */
function listedIssues(message: string): unknown[] | undefined {
  if (!message.startsWith('[')) return undefined
  try {
    const parsed: unknown = JSON.parse(message)
    return Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Текст из тела: свой `message`, если его метит `data.code` или он по-русски, иначе первая русская подсказка валидации. */
function textOf(body: Fields | undefined, payload: Fields | undefined): string | undefined {
  const message = typeof body?.message === 'string' ? body.message : ''
  if (message && typeof payload?.code === 'string') return message
  const listed = listedIssues(message)
  if (!listed && CYRILLIC.test(message)) return message
  for (const issue of Array.isArray(payload?.issues) ? payload.issues : (listed ?? [])) {
    const hint = asFields(issue)?.message
    if (typeof hint === 'string' && CYRILLIC.test(hint)) return hint
  }
  return undefined
}

/** Что случилось с запросом. Принимает что угодно, в том числе уже готовый `Failure` (свой класс ошибки поверх него). */
export function describeFailure(error: unknown): Failure {
  const fields = asFields(error) ?? {}
  if (isFailure(fields)) return fields

  const status = statusOf(fields)
  const kind = status === undefined ? kindWithoutStatus(error, fields) : kindOfStatus(status)
  const data = fields.data
  /* `createAppError` и `createError`, брошенные в этом же процессе, — сами себе тело: сервер отдал бы их `message` и `data` как есть. */
  const isRefusal = error instanceof Error && error.name === 'HTTPError' && fields.unhandled !== true
  const body = isRefusal ? fields : asFields(data)
  const payload = asFields(body?.data)
  const code = payload?.code ?? body?.code
  const details = asFields(payload?.details ?? body?.details)
  /* Слова своего `throw new Error('…')`. Только у простого `Error`: в `TypeError` и `DOMException` Safari кладёт слова системы на её
     языке. */
  const isOwn = error instanceof Error && error.name === 'Error'
  const text = textOf(isOwn ? fields : body, payload)
  /* Повторить без вреда можно всё, кроме POST. */
  const isPost = asFields(fields.options)?.method === 'POST'
  /* Не булево: вне браузера `onLine` нет вовсе. */
  const online: unknown = globalThis.navigator?.onLine

  return {
    kind,
    ...(status !== undefined && { status }),
    ...(typeof code === 'string' && { code }),
    ...(details && { details }),
    ...(data !== undefined && { data }),
    ...(text !== undefined && { text }),
    isOutcomeUnknown: isPost && mayHaveRun({ kind, data }),
    offline: online === false,
    cause: error,
  }
}

/**
 * Виноваты сервер или связь, а не сама просьба. О таком сбое чтения раньше страницы скажет полоска `/query/notice`, а своя панель нужна для
 * отказа по делу (403, 404): `v-if="error && !isOutage(error)"`.
 */
export function isOutage(error: unknown): boolean {
  const { kind, status } = describeFailure(error)
  return status === undefined ? kind !== 'aborted' : status >= 500
}

export interface FailureDictionary {
  /** Слова по виду сбоя. Без них слова есть только у `network`, `timeout`, `unavailable` и `unauthorized`. */
  kinds?: Partial<Record<Exclude<FailureKind, 'aborted'>, string>>
  /** Слова по `code`: сильнее текста сервера. */
  codes?: Partial<Record<AppErrorCode, string>>
  /** Запись осталась без ответа. */
  unknownOutcome?: string
}

export interface FailureTextOptions {
  /** Что не получилось: «Не удалось сохранить». */
  fallback: string
  /** Запрос пишет. По умолчанию — POST из самой `FetchError`; нужен для голого обрыва тела и для POST, который только читает. */
  isWrite?: boolean
}

const DEFAULT_KINDS: FailureDictionary['kinds'] = {
  network: 'Нет связи, попробуйте ещё раз',
  timeout: 'Сервер не отвечает, попробуйте ещё раз',
  unavailable: 'Сервис недоступен, попробуйте через минуту',
  unauthorized: 'Сессия кончилась, войдите заново',
}

const UNKNOWN_OUTCOME = 'Связь оборвалась. Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять'

/** Словарь проекта, один раз на приложение. Ответ `undefined` — отмена: показывать нечего. */
export function createFailureText({ kinds, codes, unknownOutcome = UNKNOWN_OUTCOME }: FailureDictionary = {}) {
  const words: FailureDictionary['kinds'] = { ...DEFAULT_KINDS, ...kinds }

  return (error: unknown, { fallback, isWrite }: FailureTextOptions): string | undefined => {
    const failure = describeFailure(error)
    const { kind, code, text } = failure
    if (kind === 'aborted') return undefined
    rememberSaid(error)
    if (codes && code !== undefined && Object.hasOwn(codes, code)) return codes[code]
    if (text !== undefined) return text
    const unknown = isWrite === undefined ? failure.isOutcomeUnknown : isWrite && mayHaveRun(failure)
    return unknown ? unknownOutcome : (words[kind] ?? fallback)
  }
}

/**
 * Сигнал, который гаснет по сроку или вместе с `signal`. `$fetch` не ставит `timeout`, если передан `signal`, поэтому в запросах
 * vue-query срок задаётся так. Своим таймером: `AbortSignal.timeout` нет в Chromium до 103 и Safari до 16, `AbortSignal.any` — в iOS до 17.4.
 */
export function timeoutSignal(ms: number, signal?: AbortSignal): AbortSignal {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('Сервер не ответил в срок', 'TimeoutError')), ms)
  const cancel = () => {
    clearTimeout(timer)
    controller.abort(signal?.reason)
  }
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  return controller.signal
}
