import * as Sentry from '@sentry/vue'
import { defineNuxtPlugin, useRouter, useRuntimeConfig } from 'nuxt/app'

import { disabledRoutes, ignoreErrors } from '#nuxt-stack/sentry/config'

import { LOCAL_HOSTS } from '../local-hosts.ts'
import { reportBlockedChunks } from './utils/chunk-report.ts'
import { buildClientSentryOptions } from './utils/client-options.ts'
import { documentUrl } from './utils/foreign-code.ts'

function capture(error: unknown): void {
  Sentry.captureException(error)
}

export default defineNuxtPlugin((nuxtApp) => {
  const { location } = window
  /* Решение одно на документ: переход внутри SPA его не меняет. То же решает ранний отчёт из <head>. */
  if (LOCAL_HOSTS.includes(location.hostname) || disabledRoutes.some((route) => route.test(location.pathname))) return

  const documentUrls = new Set<string>()
  const trackDocumentUrl = (): Set<string> => documentUrls.add(documentUrl(location.href))
  trackDocumentUrl()
  useRouter().afterEach(() => {
    trackDocumentUrl()
  })

  /* V8 хранит 10 кадров, и почти все занимает обвязка консоли: место вызова в событие не попало бы. */
  Error.stackTraceLimit = 50

  const { dsn, release, tunnelEndpoint } = useRuntimeConfig().public.sentry!
  Sentry.init(
    buildClientSentryOptions({
      app: nuxtApp.vueApp,
      dsn,
      release,
      tunnel: tunnelEndpoint,
      ignoreErrors,
      documentUrls: trackDocumentUrl,
    }),
  )

  /* Поимённо, а не модулем `Sentry` целиком: значение-пространство имён удерживает в сборке весь пакет. */
  reportBlockedChunks({
    captureEvent: (event) => Sentry.captureEvent(event),
    addBreadcrumb: (breadcrumb) => {
      Sentry.addBreadcrumb(breadcrumb)
    },
  })

  nuxtApp.hook('app:error', capture)
  nuxtApp.hook('vue:error', capture)
})
