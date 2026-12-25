import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'
import { useRuntimeConfig } from 'nuxt/server'

import { BUILD_HEADER } from '../../watch.ts'

/* The build that responded: the tab checks pods against it before reloading. Separate from guard: the build check works without it. */
export default definePlugin((nitroApp) => {
  const { app } = useRuntimeConfig()
  nitroApp.hooks.hook('request', (event) => {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typed as cut-down `HTTPEvent`, an `H3Event` arrives */
    const { res } = event as H3Event
    res.headers.set(BUILD_HEADER, app.buildId)
    res.errHeaders.set(BUILD_HEADER, app.buildId)
  })
})
