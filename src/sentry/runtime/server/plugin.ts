import { isInitialized } from '@sentry/bun'
import type { NitroAppPlugin } from 'nitro/types'

import errorReportFilter from '#nuxt-stack/sentry/error-filter'

import { captureNitroError } from '../utils/capture-nitro-error.ts'

const sentryPlugin: NitroAppPlugin = ({ hooks }) => {
  /* Without init not a single event would be sent, and no one would notice. The prerender worker lives only for
     the duration of the build and has no Sentry. */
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
