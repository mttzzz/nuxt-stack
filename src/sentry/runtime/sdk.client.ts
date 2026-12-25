import { consoleSandbox, filterCollectedUrl, triggerHandlers } from '@sentry/core'
import { addBreadcrumb, captureEvent, captureException, getCurrentScope, init, isEnabled, withScope } from '@sentry/vue'
import type { NuxtApp } from 'nuxt/app'

import { ignoreErrors } from '#nuxt-stack/sentry/config'

import { reportBlockedChunks } from './utils/chunk-report.ts'
import { buildClientSentryOptions } from './utils/client-options.ts'
import { reportProblem } from './utils/logger-report.ts'
import { type Noticed, outlet, type Problem } from './utils/outlet.ts'

/* SDK Sentry — отдельный чанк: всё, что импортирует `@sentry`, стоит здесь и ниже. Загружает его plugin.client.ts.

   Имена поимённо, а не `import * as Sentry`: объект пространства имён, взятый значением, удерживает в сборке весь пакет вместе с replay и
   feedback — десятки килобайт. */

function send({ level, mechanism, thrown, line, frame }: Problem): void {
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
    const hint = { mechanism, captureContext: { level, extra: line && { arguments: line.args } } }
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
    }),
    beforeBreadcrumb: (breadcrumb) =>
      past === undefined ? breadcrumb : { ...breadcrumb, timestamp: past.event.timestamp },
  })
  client?.on('preprocessEvent', (event) => {
    if (past === undefined) return
    event.timestamp = past.event.timestamp
    event.request = { ...event.request, url: filterCollectedUrl(past.event.request.url, client) }
  })

  outlet.take = send
  outlet.print = (method, args) => {
    consoleSandbox(() => {
      console[method](...args)
    })
  }
  /* О сбоях чанков дальше говорит SDK, а не скрипт из <head>. */
  Reflect.deleteProperty(window, '__nuxtStackSentry')
  reportBlockedChunks({ captureEvent, addBreadcrumb })
  for (past of noticed.splice(0)) send(past)
  past = undefined
}
