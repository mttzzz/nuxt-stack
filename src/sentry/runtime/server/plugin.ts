import { isInitialized } from '@sentry/bun'
import type { NitroAppPlugin } from 'nitro/types'

import errorReportFilter from '#nuxt-stack/sentry/error-filter'

import { captureNitroError } from '../utils/capture-nitro-error.ts'

const sentryPlugin: NitroAppPlugin = ({ hooks }) => {
  /* Без init ни одно событие не ушло бы, и никто бы этого не заметил. Воркер пререндера живёт только на время сборки, Sentry в нём нет. */
  if (!import.meta.prerender && !isInitialized()) {
    throw new Error(
      '[nuxt-stack] Sentry не поднят до кода приложения: первым импортом `.output/server/index.mjs` должен стоять `./instrument.server.mjs`',
    )
  }
  hooks.hook('error', (error, context) => {
    captureNitroError(error, context, errorReportFilter)
  })
}

export default sentryPlugin
