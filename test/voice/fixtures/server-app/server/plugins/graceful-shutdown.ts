import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

import { db } from '../utils/db'

export const { plugin } = defineGracefulShutdown({
  close: [{ name: 'Postgres', close: () => db.$client.end({ timeout: 1 }), timeoutMs: 3_000 }],
})
export default plugin
