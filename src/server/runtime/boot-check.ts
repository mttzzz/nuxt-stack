import { requiredEnv } from '#nuxt-stack/boot-check'

import { isDeployed } from '../deployed.ts'

/* BEFORE THE APPLICATION CODE, as a separate build entry (../boot-check.ts). A Nitro plugin would be too
   late: the database module without an address already throws on import, and instead of the whole list the log
   would name a single variable. What is thrown here is printed and sent by Sentry, which also ends the process
   with an error: the pod does not become ready, the rollout stalls, and the previous pods keep working. */

/* Through `globalThis`: the bundler would replace `process.env.NODE_ENV` with "production". */
const { env } = globalThis.process

if (isDeployed(env)) {
  const missing = requiredEnv.filter((name) => !env[name]?.trim())
  if (env.NODE_ENV !== 'production') missing.unshift('NODE_ENV=production')
  if (missing.length > 0) throw new Error(`[nuxt-stack] сервер не стартует, в окружении нет: ${missing.join(', ')}`)
}
