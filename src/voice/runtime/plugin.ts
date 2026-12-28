/* Hands the build's news to the server part and starts the tick. A plugin, so it runs in every pod, one that serves no HTTP too. */

import { definePlugin } from 'nitro'

import { news, project } from '#nuxt-stack/voice/build'
import voice from '#nuxt-stack/voice/project'

import { isDeployed } from '../../server/deployed.ts'
import { provideBuild } from '../core.ts'

export default definePlugin((app) => {
  provideBuild({ project, news })
  /* A dev server, a test and a prerender tell nobody anything. */
  if (import.meta.prerender || !isDeployed(process.env)) return
  const stop = voice.start()
  /* Awaited by the shutdown before it closes the project's pool. */
  app.hooks.hook('shutdown', ({ waitUntil }) => waitUntil(stop()))
})
