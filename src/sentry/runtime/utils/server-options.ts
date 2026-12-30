import {
  type BunOptions,
  bunHttpServerIntegration,
  bunServerIntegration,
  captureConsoleIntegration,
  consoleIntegration,
  contextLinesIntegration,
  defaultStackParser,
  eventFiltersIntegration,
  functionToStringIntegration,
  httpIntegration,
  linkedErrorsIntegration,
  modulesIntegration,
  nodeContextIntegration,
  onUncaughtExceptionIntegration,
  onUnhandledRejectionIntegration,
  processSessionIntegration,
  requestDataIntegration,
} from '@sentry/bun'
import type { ErrorEvent, Event, EventHint, Integration, StackParser } from '@sentry/core'

import { cleanStrings } from '../../privacy.ts'
import { DATA_COLLECTION } from './data-collection.ts'
import { isDeliberateRefusal, isUnhandledHttpError, thrownValue } from './http-error.ts'
import { withReadableTitle } from './readable-title.ts'
import { hiddenIn, withoutHidden } from './refused-values.ts'
import { cleanText } from './server-text.ts'

/* Options for the server-side `Sentry.init`. Integrations are listed by name, SDK defaults are not used:
   they grow from version to version, and some of them are harmful here. Fetch clogs the breadcrumbs with
   outgoing requests, Dedupe drops identical events across the whole process, NodeSystemError cuts the
   path out of the ENOENT text, framework integrations complain about diagnostics channels on every start. */

/* No request bodies and no per-request sessions. */
const REQUESTS = { maxRequestBodySize: 'none', sessions: false } as const

/* h3 prints an uncaught error itself, and the `error` hook (capture-nitro-error.ts) sends the same error
   with its real type: the console line is a duplicate.
   The Nitro cache prints a deliberate 4xx, that is not an event either. */
function isEchoOfHook(event: Event, { originalException }: EventHint): boolean {
  if (event.logger !== 'console') return false
  return isUnhandledHttpError(originalException)
    ? thrownValue(originalException) != null
    : isDeliberateRefusal(originalException)
}

/* The SDK clips the message of a breadcrumb to this length right after `beforeBreadcrumb`, and a value cut in two could not be found. */
const BREADCRUMB_MAX_CHARS = 2048

/* In fields and breadcrumbs an error is a plain object by now, with the same names. */
function withoutSecrets(event: ErrorEvent, { originalException }: EventHint): ErrorEvent {
  const hidden = hiddenIn([originalException, event.extra, event.contexts, event.breadcrumbs])
  /* A `stack` begins with the message, and lines of somebody's stack inside the value have become frames of ours. */
  const stacks = hidden.map(([secret]) => secret).filter((secret) => /^\s*at /mu.test(secret))
  for (const { stacktrace } of stacks.length === 0 ? [] : (event.exception?.values ?? [])) {
    if (stacktrace?.frames === undefined) continue
    stacktrace.frames = stacktrace.frames.filter(
      ({ filename, function: name }) => !stacks.some((stack) => stack.includes(filename ?? name ?? '')),
    )
  }
  return cleanStrings(withReadableTitle(event), (text, field) => cleanText(withoutHidden(text, hidden), field))
}

/* A `stack` begins with the message, and the SDK looks for frames there too: a line `at time zone 'UTC'` of an SQL text became one.
   The frames are the last lines, as Bun writes them. The first line stays, an empty one: some callers skip it. */
const parseStack: StackParser = (stack, ...rest) => {
  const lines = stack.trimEnd().split('\n')
  const frames = lines.slice(lines.findLastIndex((line) => !line.startsWith('    at ')) + 1)
  return defaultStackParser(['', ...frames].join('\n'), ...rest)
}

export function buildServerSentryOptions({
  extraIntegrations,
  ...identity
}: Pick<BunOptions, 'dsn' | 'release' | 'enabled'> & { extraIntegrations: Integration[] }): BunOptions {
  return {
    ...identity,
    integrations: [
      eventFiltersIntegration(),
      functionToStringIntegration(),
      linkedErrorsIntegration(),
      requestDataIntegration(),
      consoleIntegration(),
      captureConsoleIntegration({ levels: ['warn', 'error'] }),
      onUncaughtExceptionIntegration(),
      /* The server entry already writes this error (../../../server/process-errors.ts): the SDK would repeat it as two more records. */
      onUnhandledRejectionIntegration({ mode: 'none' }),
      contextLinesIntegration(),
      nodeContextIntegration(),
      modulesIntegration(),
      processSessionIntegration(),
      bunServerIntegration(REQUESTS),
      bunHttpServerIntegration(REQUESTS),
      httpIntegration(REQUESTS),
      ...extraIntegrations,
    ],
    /* External services get no `sentry-trace` or `baggage` headers. */
    tracePropagationTargets: [],
    /* Without this the SDK on Bun patches loaded modules for the sake of spans, which do not exist here. */
    enableRuntimeChannelInjection: false,
    dataCollection: DATA_COLLECTION,
    attachStacktrace: true,
    stackParser: parseStack,
    normalizeDepth: 8,
    /* An outgoing request via node:http. The SDK hides only keys in its query, but not personal data. */
    beforeBreadcrumb: (breadcrumb) => {
      if (breadcrumb.category === 'http') delete breadcrumb.data?.['url.query']
      const { message = '', data } = breadcrumb
      if (message.length > BREADCRUMB_MAX_CHARS) breadcrumb.message = withoutHidden(message, hiddenIn(data))
      return breadcrumb
    },
    beforeSend: (event, hint) => (isEchoOfHook(event, hint) ? null : withoutSecrets(event, hint)),
  }
}
