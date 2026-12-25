import { triggerHandlers } from '@sentry/core'
import { addBreadcrumb, captureEvent, captureException, getCurrentScope, init, isEnabled, withScope } from '@sentry/vue'
import type { NuxtApp } from 'nuxt/app'

import { ignoreErrors } from '#nuxt-stack/sentry/config'

import { applyRules, SECRET_QUERY } from '../privacy.ts'
import { reportBlockedChunks } from './utils/chunk-report.ts'
import { buildClientSentryOptions } from './utils/client-options.ts'
import { reportProblem } from './utils/logger-report.ts'
import { type Noticed, outlet, type Problem } from './utils/outlet.ts'

/* SDK Sentry — отдельный чанк: всё, что импортирует `@sentry`, стоит здесь и ниже. Загружает его plugin.client.ts.

   Имена поимённо, а не `import * as Sentry`: объект пространства имён, взятый значением, удерживает в сборке весь пакет вместе с replay и
   feedback — десятки килобайт. */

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
    /* Непойманное не-исключение — обработчикам самого SDK: в `captureException` не сказать, что это отклонённый промис. */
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
  /** Адреса, которые носил документ, вместе с нынешним. */
  documentUrls: () => ReadonlySet<string>
  /** Замеченное до SDK; забирается, когда SDK поднялся. */
  noticed: Noticed[]
  /** Отметка Release Health от этой страницы уже ушла. */
  isMarked: boolean
}

export function startSdk({ nuxtApp, documentUrls, noticed, isMarked }: SdkStart): void {
  /* Пока отправляется замеченное, часы и адрес у событий и крошек — той минуты, когда это случилось. */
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
  /* О сбоях чанков дальше говорит SDK, а не скрипт из <head>. */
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
