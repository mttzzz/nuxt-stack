/* A ready pod of a rollout notes that it serves and tells Telegram where the bot's updates go, once a start. Not before: a rollout that
   never becomes ready would leave Telegram calling a route the pods of before do not have. A plugin, so it runs in every pod, one that
   serves no HTTP too; the start does not wait for it. */

import { definePlugin } from 'nitro'
import type { NitroApp } from 'nitro/types'

import telegram from '#nuxt-stack/telegram/project'
import { readiness } from '#nuxt-stack/telegram/readiness'

import { createLogger } from '../../../sentry/runtime/logger.ts'
import { isDeployed } from '../../../server/deployed.ts'

const ASK_MS = 1_000

/* Asked inside the process: 503 while a barrier is not passed or the pod is stopping. A server without the route (404) is ready once it
   listens, which is by the time of the first ask. */
async function untilReady(app: NitroApp): Promise<void> {
  await Bun.sleep(ASK_MS)
  const { status } = await app.fetch(new Request(`http://localhost${readiness}`))
  if (status !== 200 && status !== 404) return untilReady(app)
}

export default definePlugin((app) => {
  /* A dev server, a test, a lane and a prerender take the webhook of a bot from nobody. */
  if (import.meta.prerender || !isDeployed(process.env)) return
  void (async () => {
    await untilReady(app)
    await telegram.served().catch((error: unknown) => createLogger('telegram').warn('под не отмечен', { error }))
    await telegram.register()
  })()
})
