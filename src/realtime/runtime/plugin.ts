/* The live messages start with the server. A plugin, so it runs in every pod, one that serves no HTTP too. */

import { definePlugin } from 'nitro'

import realtime from '#nuxt-stack/realtime/project'

export default definePlugin(() => {
  if (import.meta.prerender) return
  realtime.start()
})
