/* The live messages start with the server. A plugin, so it runs in every pod, one that serves no HTTP too. */

import { definePlugin } from 'nitro'

import { parts } from '#nuxt-stack/realtime/parts'
import realtime from '#nuxt-stack/realtime/project'

import { reportTo } from '../outside.ts'

export default definePlugin((app) => {
  if (import.meta.prerender) return
  reportTo((error) => app.captureError?.(error, {}))
  realtime.start(parts)
  /* Awaited by the shutdown before it closes the project's pool. */
  app.hooks.hook('shutdown', ({ waitUntil }) => waitUntil(realtime.stop()))
})
