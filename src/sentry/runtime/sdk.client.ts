import { triggerHandlers } from '@sentry/core'
import { addBreadcrumb, captureEvent, captureException, getCurrentScope, init, isEnabled, withScope } from '@sentry/vue'
import type { NuxtApp } from 'nuxt/app'

import { ignoreErrors } from '#nuxt-stack/sentry/config'

import { applyRules, SECRET_QUERY } from '../privacy.ts'
import { reportBlockedChunks } from './utils/chunk-report.ts'
import { buildClientSentryOptions } from './utils/client-options.ts'
import { reportProblem } from './utils/logger-report.ts'
import { type Noticed, outlet, type Problem } from './utils/outlet.ts'

/* The Sentry SDK is a separate chunk: everything that imports `@sentry` is here and below. plugin.client.ts loads it.

   Names are imported one by one, not as `import * as Sentry`: a namespace object used as a value keeps the whole package in the build,
   including replay and feedback — tens of kilobytes. */

/* For something thrown that is not an `Error` the SDK takes the stack of its own call. While it sends what happened before it, that stack is the same
   for all of them, and Sentry would merge different faults into one issue. */
const NO_STACK = Object.assign(new Error('before the SDK'), { stack: '' })

function send({ level, mechanism, thrown, line, frame }: Problem, syntheticException?: Error): void {
  if (line?.tag !== undefined) {
    const { tag, message, args, site } = line
    reportProblem(
      { addBreadcrumb, captureException, getCurrentScope, isEnabled },
      { level, tag, message, args },
      () => site,
    )
    return
  }
  const isError = thrown instanceof Error
  if (line === undefined && mechanism !== undefined && !isError) {
    /* An uncaught non-exception goes to the SDK's own handlers: `captureException` cannot say that it is a rejected promise. */
    if (frame === undefined) triggerHandlers('unhandledrejection', { reason: thrown })
    else triggerHandlers('error', { msg: thrown, url: frame.filename, line: frame.lineno, column: frame.colno })
    return
  }
  withScope((scope) => {
    const hint = { mechanism, syntheticException, captureContext: { level, extra: line && { arguments: line.args } } }
    if (line) scope.addEventProcessor((event) => Object.assign(event, { logger: 'console' }))
    if (line && !isError) scope.captureMessage(line.message, level, { ...hint, syntheticException: line.site })
    else scope.captureException(thrown, hint)
  })
}

export interface SdkStart {
  nuxtApp: NuxtApp
  /** URLs the document has had, including the current one. */
  documentUrls: () => ReadonlySet<string>
  /** What was noticed before the SDK; taken once the SDK is up. */
  noticed: Noticed[]
  /** The Release Health mark from this page has already been sent. */
  isMarked: boolean
}

export function startSdk({ nuxtApp, documentUrls, noticed, isMarked }: SdkStart): void {
  /* While what was noticed is being sent, the clock and URL of events and breadcrumbs are those of the moment it happened. */
  let past: Noticed | undefined

  const { __nuxtStackSentry: sender } = window
  const { dsn, release, tunnelEndpoint } = nuxtApp.$config.public.sentry!
  const client = init({
    ...buildClientSentryOptions({
      app: nuxtApp.vueApp,
      dsn,
      release,
      tunnel: tunnelEndpoint,
      ignoreErrors,
      documentUrls,
      isMarked,
      nativeFetch: sender!.fetch,
    }),
    beforeBreadcrumb: (breadcrumb) =>
      past === undefined ? breadcrumb : { ...breadcrumb, timestamp: past.event.timestamp },
  })
  client?.on('preprocessEvent', (event) => {
    if (past === undefined) return
    event.timestamp = past.event.timestamp
    event.request = { ...event.request, url: applyRules(past.event.request.url, [SECRET_QUERY]) }
  })

  outlet.take = (problem) => send(problem)
  /* From here on the SDK reports chunk failures, not the script from <head>. */
  Reflect.deleteProperty(window, '__nuxtStackSentry')
  reportBlockedChunks({ captureEvent, addBreadcrumb })
  for (const problem of noticed.splice(0)) {
    past = problem
    try {
      send(problem, NO_STACK)
    } catch {
      /* A value that throws when read must not take the rest of the queue with it. */
      captureEvent(problem.event)
    }
  }
  past = undefined
}
