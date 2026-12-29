/* PARSING OF A REQUEST FAILURE, shared by server and browser: the kind, our server's words and whether it could have performed the write.
   The package shows nothing itself: the project renders the toast or the text on the page. No dependencies: the file goes into the app
   entry and is loaded in `bun test`. */

import { say } from '../words/errors/index.ts'
import { HAS_LANGUAGES, nowSaid, refusalOf } from '../words/index.ts'
import { type Fields, isFields } from './fields.ts'
import { rememberSaid } from './said.ts'

/** The project adds its own codes: `declare module '@mttzzz/nuxt-stack/errors' { interface Register { errorCode: 'STALE_RECORD' } }`. */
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

/** An open string: the known codes are a hint, not a restriction. */
export type AppErrorCode = KnownCode | (string & Record<never, never>)

export type AppErrorDetails = Record<string, unknown>

/** `data` of our server's error response body. */
export interface AppErrorData {
  code?: AppErrorCode
  details?: AppErrorDetails
  causeId?: string
}

export type FailureKind =
  /** Cancelled by us: there is nothing to show. */
  | 'aborted'
  /** There is no response, or it did not arrive in full. */
  | 'network'
  /** The deadline expired. */
  | 'timeout'
  /** 502, 503, 504: the gateway or the pod, and also our server that got no response further down the chain. */
  | 'unavailable'
  /** 401. */
  | 'unauthorized'
  /** 403. */
  | 'forbidden'
  /** Other 4xx. */
  | 'rejected'
  /** Other 5xx. */
  | 'server'
  /** A bug in our own code: the caller must send it to Sentry. */
  | 'bug'

export interface Failure {
  kind: FailureKind
  /** Absent: there was no response. */
  status?: number
  /** `data.code` of the body, otherwise the top-level `code` (that is how Better Auth responds). */
  code?: AppErrorCode
  details?: AppErrorDetails
  /** The failure body as received. */
  data?: unknown
  /** Our server's words for a person. */
  text?: string
  /** The write may have happened: the POST got no response or got a 502–504 that is not ours. */
  isOutcomeUnknown: boolean
  /** No network now, at the moment of parsing: parse the error once, not on every render. */
  offline: boolean
  cause: unknown
}

/** The body arrived but has the wrong shape (truncated JSON parses into a string without an error): the same as a dropped connection. */
export class MalformedResponseError extends TypeError {
  override name = 'MalformedResponseError'
}

/** `TypeError` texts with which browsers abort a request and the reading of a body. */
export const NETWORK_ERROR_MESSAGES: readonly string[] = [
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource.',
  'The network connection was lost.',
  'The Internet connection appears to be offline.',
  'network error',
]

/* The Sentry SDK appends the ` (host)` tail to the text. */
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

/* A failure without a status. Two forms of one fault: `FetchError` from `fetch` itself and a bare
   body-read exception, which ofetch does not catch. */
function kindWithoutStatus(error: unknown, fields: Fields): FailureKind {
  if (error instanceof MalformedResponseError) return 'network'
  /* This is how vue-query answers those who were waiting for a read it cancelled. */
  if (fields.message === 'CancelledError') return 'aborted'
  if (fields.name === 'FetchError') {
    const cause = asFields(fields.cause)
    const signal = asFields(fields.options)?.signal
    const aborted = signal instanceof AbortSignal && signal.aborted
    const reason: unknown = aborted ? signal.reason : undefined
    /* In WebKit an expired deadline arrives with `AbortError` as the cause, and only the signal's reason tells it apart. */
    if (cause?.name === 'TimeoutError' || asFields(reason)?.name === 'TimeoutError') return 'timeout'
    return aborted && (cause?.name === 'AbortError' || fields.cause === reason) ? 'aborted' : 'network'
  }
  if (fields.name === 'TimeoutError') return 'timeout'
  /* A bare `AbortError` is a cancel in the middle of the body, and in Firefox also a body cut off after a 200. The error carries no signal,
     and keeping silent about a fault is worse than saying «нет связи» after one's own cancel. In Bun on the server a cut-off body is
     a `TypeError` with a code, not with one of these texts. */
  const isCut =
    fields.name === 'AbortError' ||
    (error instanceof TypeError &&
      (fields.code === 'ECONNRESET' || NETWORK_ERROR_MESSAGES.includes(error.message.replace(HOST_SUFFIX, ''))))
  return isCut ? 'network' : 'bug'
}

/* Whether the server may have performed the write: there is no response, or the gateway answered for it.
   With our own 502 that has a text the outcome is known: our response is recognized by its body,
   an object with a `message` string, while the gateway sends HTML or bare text. */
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

/* zod's `error.message` is a JSON list of all issues: that is how it arrives in `message` from `readValidatedBody` with a validation
   function and from `message: error.message`. */
function listedIssues(message: string): unknown[] | undefined {
  if (!message.startsWith('[')) return undefined
  try {
    const parsed: unknown = JSON.parse(message)
    return Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Text from the body: its own `message` if `data.code` marks it or it is in Russian, otherwise the first Russian validation hint. */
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

/** In a portal with languages the letters of a text prove nothing: a text is written for a person when it is marked by `data.code`, in whatever
 *  language. A refusal of the package is said in the present one: by its code, and where projects use the code too, by the text. */
function markedText(body: Fields | undefined, code: unknown, details: unknown): string | undefined {
  const own = refusalOf(code, details)
  if (own !== undefined) return own
  const isMarked = typeof asFields(body?.data)?.code === 'string'
  return isMarked && typeof body?.message === 'string' && body.message !== '' ? nowSaid(body.message) : undefined
}

/** What happened to the request. Accepts anything, including a ready `Failure` (your own error class on top of it). */
export function describeFailure(error: unknown): Failure {
  const fields = asFields(error) ?? {}
  if (isFailure(fields)) return fields

  const status = statusOf(fields)
  const kind = status === undefined ? kindWithoutStatus(error, fields) : kindOfStatus(status)
  const data = fields.data
  /* `createAppError` and `createError` thrown in this same process are their own body: the server would
     return their `message` and `data` as is. */
  const isRefusal = error instanceof Error && error.name === 'HTTPError' && fields.unhandled !== true
  const body = isRefusal ? fields : asFields(data)
  const payload = asFields(body?.data)
  const code = payload?.code ?? body?.code
  const details = asFields(payload?.details ?? body?.details)
  /* The words of our own `throw new Error('…')`. Only for a plain `Error`: into `TypeError` and
     `DOMException` Safari puts the system's words in the system's language. */
  const isOwn = error instanceof Error && error.name === 'Error'
  const words = isOwn ? fields : body
  const text = HAS_LANGUAGES ? markedText(words, code, details) : textOf(words, payload)
  /* Everything except POST can be repeated without harm. */
  const isPost = asFields(fields.options)?.method === 'POST'
  /* Not a boolean: outside the browser `onLine` does not exist at all. */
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
 * The server or the connection is at fault, not the request itself. For a failed read, the `/query/notice`
 * strip reports such a failure before the page does, and your own panel is needed for a refusal on the merits
 * (403, 404): `v-if="error && !isOutage(error)"`.
 */
export function isOutage(error: unknown): boolean {
  const { kind, status } = describeFailure(error)
  return status === undefined ? kind !== 'aborted' : status >= 500
}

export interface FailureDictionary {
  /** Words by failure kind. Without them only `network`, `timeout`, `unavailable` and `unauthorized` have words. */
  kinds?: Partial<Record<Exclude<FailureKind, 'aborted'>, string>>
  /** Words by `code`: they take precedence over the server's text. */
  codes?: Partial<Record<AppErrorCode, string>>
  /** A write got no response. */
  unknownOutcome?: string
}

export interface FailureTextOptions {
  /** What failed: «Не удалось сохранить». */
  fallback: string
  /**
   * The request writes. Default: POST taken from the `FetchError` itself; needed for a bare body cut-off
   * and for a POST that only reads.
   */
  isWrite?: boolean
}

const DEFAULT_KINDS: FailureDictionary['kinds'] = say.kinds

/* Read once, before the app, so in the default language: `nowSaid` turns it into the present one. */
const UNKNOWN_OUTCOME = say.unknownOutcome

/** The project's dictionary, once per application. An `undefined` result means cancellation: there is nothing to show. */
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
    if (unknown) return nowSaid(unknownOutcome)
    return (HAS_LANGUAGES ? { ...DEFAULT_KINDS, ...kinds } : words)[kind] ?? fallback
  }
}

/**
 * A signal that aborts on a deadline or together with `signal`. `$fetch` does not set `timeout` if `signal` is passed, so in vue-query
 * requests the deadline is set this way. With our own timer: `AbortSignal.timeout` is missing in Chromium before 103 and Safari before 16,
 * `AbortSignal.any` in iOS before 17.4.
 */
export function timeoutSignal(ms: number, signal?: AbortSignal): AbortSignal {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException(say.timedOut, 'TimeoutError')), ms)
  const cancel = () => {
    clearTimeout(timer)
    controller.abort(signal?.reason)
  }
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  return controller.signal
}
