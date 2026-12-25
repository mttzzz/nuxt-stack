import { flush } from '@sentry/bun'
import { defineHandler } from 'nitro/h3'

import { runNightly } from '../utils/run-checks'

/* A run that bypasses the queue: the queue would not let two run in parallel. By the time of the response
   its events are already at the receiver. */
export default defineHandler(async () => {
  const report = await runNightly()
  await flush(5_000)
  return report
})
