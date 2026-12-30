import type * as SentryCore from '@sentry/core'

import { SECRETS, applyRules } from '../../privacy.ts'
import { clip } from './clip.ts'
import { causeAmong, errorAmong } from './log-call.ts'

/* What the server logger sends to Sentry on `warn` and `error`; the one of the browser sends the same (browser-event.ts), with the title from
   here. The logger itself creates the issue, not `captureConsoleIntegration`: that one joins the arguments via `String()`, and the title shows
   `[object Object]` instead of the cause.

   If there is an `Error` among the arguments, it is sent, with its own stack. Otherwise the message
   `[tag] text: cause` is sent with the stack of the call site.
   No fingerprint is set: Sentry groups by stack, so an id or address in the text does not split an issue
   into hundreds. */

/* The functions come from the package the app runs init with: on a version mismatch, our own copy of
   `@sentry/core` holds its own client, and events would silently go nowhere. */
export type ReportingSdk = Pick<
  typeof SentryCore,
  'addBreadcrumb' | 'captureException' | 'getCurrentScope' | 'isEnabled'
>

export type LogMethod = (message: string, ...args: unknown[]) => void

export interface LoggedProblem {
  level: 'warning' | 'error'
  tag: string
  message: string
  args: unknown[]
}

const CAUSE_MAX_LENGTH = 120
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu

/** `[tag] text: cause`. The cause is the first line, without UUIDs and at most 120 characters: people read
 *  the title. Its secrets are cut out before that, by the caller: no rule would recognize half a token. */
export function titleOf(tag: string, message: string, cause: unknown): string {
  const [firstLine = ''] = typeof cause === 'string' ? cause.trim().split(/\r?\n/u, 1) : []
  const line = firstLine.replaceAll(UUID, '<uuid>').replaceAll(/\s+/gu, ' ').trim()
  if (line === '') return `[${tag}] ${message}`
  return `[${tag}] ${message}: ${line.length > CAUSE_MAX_LENGTH ? `${clip(line, CAUSE_MAX_LENGTH - 1)}…` : line}`
}

/**
 * A breadcrumb and one event per logger call. The breadcrumb is added explicitly: the logger's line goes to the console bypassing the SDK.
 * `siteOf` returns an error whose stack starts at whoever called the logger. `clean` is for the cause in the title, before it is clipped.
 */
export function reportProblem(
  sdk: ReportingSdk,
  { level, tag, message, args }: LoggedProblem,
  siteOf: () => Error,
  clean = (text: string): string => text,
): void {
  if (!sdk.isEnabled()) return
  const error = errorAmong(args)
  const cause = error === undefined ? causeAmong(args) : error.message
  const title = titleOf(tag, message, typeof cause === 'string' ? applyRules(clean(cause), SECRETS) : cause)
  sdk.addBreadcrumb({ category: tag, message: title, level, data: args.length > 0 ? { args } : undefined })
  if (error !== undefined) {
    sdk.captureException(error, { level, tags: { source: tag }, extra: { logger: `[${tag}] ${message}`, args } })
    return
  }
  /* The scope method, not `Sentry.captureMessage`: only it accepts a custom stack. */
  sdk.getCurrentScope().captureMessage(title, level, {
    syntheticException: siteOf(),
    captureContext: { level, tags: { source: tag }, extra: { message, args } },
  })
}
