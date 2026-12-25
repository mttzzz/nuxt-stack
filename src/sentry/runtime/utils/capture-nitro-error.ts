import { captureException } from '@sentry/bun'

import { deliberateHttpError, isDeliberateRefusal, isUnhandledHttpError, thrownValue } from './http-error.ts'

/* The SDK sends process errors itself: it subscribed to the same events before the server entry did. */
const PROCESS_TAGS: ReadonlySet<string> = new Set(['unhandledRejection', 'uncaughtException'])

/** The project's filter (`stack.sentry.errorReportFilter`): `false` means not an event. */
export type ErrorReportFilter = (error: unknown) => boolean

const CAUSE_DEPTH = 5

/* The `data` of a foreign error is the response body of an external API, and it can contain personal data. That
   error sits in `cause` or deeper: `HTTPError` puts the whole settings object there. */
function isForeignData(data: unknown, cause: unknown): boolean {
  let link = cause
  for (let depth = 0; depth < CAUSE_DEPTH && typeof link === 'object' && link !== null; depth += 1) {
    if (link instanceof Error && Reflect.get(link, 'data') === data) return true
    link = Reflect.get(link, 'cause')
  }
  return false
}

/** Whether an error thrown by a handler is an event: a deliberate 4xx is a response, not a failure;
 * the project's filter decides the rest. */
export const isReported = (error: unknown, filter: ErrorReportFilter): boolean =>
  !isDeliberateRefusal(error) && filter(error)

/**
 * Nitro's `error` hook: without it the SDK sees only process crashes, and 5xx from handlers never reach it.
 * The SDK adds the request's address, method and headers itself.
 */
export function captureNitroError(error: unknown, { tags }: { tags?: string[] }, filter: ErrorReportFilter): void {
  if (tags?.some((tag) => PROCESS_TAGS.has(tag)) || !isReported(error, filter)) return

  /* `data` is taken only from a deliberate error, and only if it is that error's own. */
  const { data, cause } = deliberateHttpError(error) ?? {}
  const appData = isForeignData(data, cause) ? undefined : data

  captureException(isUnhandledHttpError(error) ? (thrownValue(error) ?? error) : error, {
    /* The SDK sets `synthetic` on a thrown non-exception, and the issue title would become the function name instead of the text. */
    mechanism: { handled: false, type: 'nitro', synthetic: false },
    captureContext: { tags: { source: 'nitro-error-hook' }, extra: appData === undefined ? {} : { appData } },
  })
}
