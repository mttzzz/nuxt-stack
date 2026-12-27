/* Tells Telegram where the bot's updates go, once a start of a deployed server; the start does not wait for it. A plugin, so it runs in
   every pod, one that serves no HTTP too. */

import { definePlugin } from 'nitro'

import telegram from '#nuxt-stack/telegram/project'

import { isDeployed } from '../../../server/deployed.ts'

export default definePlugin(() => {
  /* A dev server, a test, a lane and a prerender take the webhook of a bot from nobody. */
  if (import.meta.prerender || !isDeployed(process.env)) return
  void telegram.register()
})
