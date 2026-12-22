import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

import { sql } from '../db'

const { plugin } = defineGracefulShutdown({
  requestsTimeoutMs: 1_000,
  close: [{ name: 'postgres', timeoutMs: 1_000, close: () => sql.end({ timeout: 1 }) }],
})

export default plugin
