import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

import { pool } from '../pool'

const step = (name: string, close: () => void = () => {}) => ({
  name,
  timeoutMs: 1_000,
  close: async () => {
    close()
    process.stdout.write(`step ${name}\n`)
  },
})

const { plugin } = defineGracefulShutdown({
  requestsTimeoutMs: 8_000,
  drain: [step('jobs')],
  close: [
    step('redis'),
    step('postgres', () => {
      pool.open = false
    }),
  ],
})

export default plugin
