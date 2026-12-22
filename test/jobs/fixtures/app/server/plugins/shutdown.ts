import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

import { jobs } from '../utils/jobs'

const { plugin } = defineGracefulShutdown({
  requestsTimeoutMs: 10_000,
  drain: [{ name: 'задачи', close: jobs.stop, timeoutMs: 15_000 }],
  close:
    process.env.FIXTURE_FORGETS_CLOSE === '1' ? [] : [{ name: 'соединения шины', close: jobs.close, timeoutMs: 5_000 }],
})

export default plugin
