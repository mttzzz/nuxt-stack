import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

import realtime from '../realtime'
import { db } from '../utils/db'

export const { plugin } = defineGracefulShutdown({
  close: [
    { name: 'Realtime', close: () => realtime.idle(), timeoutMs: 5_000 },
    { name: 'Postgres', close: () => db.$client.end({ timeout: 1 }), timeoutMs: 3_000 },
  ],
})
export default plugin
