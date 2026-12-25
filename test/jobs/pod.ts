import { z } from 'zod'

import { createJobsWithDeadline } from '../../src/jobs/create-jobs.ts'
import { ASSETS_ROTATION, defineQueues, defineSchedules, type JobHandler, SCHEDULE_TICK } from '../../src/jobs/index.ts'

/* A whole pod: the bus, the Nitro plugin and one handler for all queues. The test starts it both in its own
   process and in a process that it then kills (`doomed-pod.ts`). */

const ONE_ATTEMPT = {
  expireInSeconds: 60,
  retentionSeconds: 3_600,
  deleteAfterSeconds: 3_600,
  retryLimit: 0,
  retryDelay: 0,
  retryBackoff: false,
  pollingIntervalSeconds: 0.5,
} as const
const TICK = { ...SCHEDULE_TICK, pollingIntervalSeconds: 0.5 } as const

export const QUEUES = defineQueues({
  'mail.send': ONE_ATTEMPT,
  'mail.short': { ...ONE_ATTEMPT, expireInSeconds: 1, retryLimit: 1 },
  'mail.pulse': { ...ONE_ATTEMPT, heartbeatSeconds: 10 },
  'tick.check': { ...TICK, expireInSeconds: 300 },
  'tick.short': { ...TICK, expireInSeconds: 1, heartbeatSeconds: undefined },
  'tick.pulse': { ...TICK, expireInSeconds: 300, heartbeatSeconds: 12 },
  'assets.gc': { ...ASSETS_ROTATION, pollingIntervalSeconds: 0.5 },
})
const SCHEDULES = defineSchedules(
  {
    'tick.check': { cron: '*/10 * * * *', missed: 'skip' },
    'tick.short': { cron: '*/10 * * * *', missed: 'skip' },
    'tick.pulse': { cron: '*/10 * * * *', missed: 'skip' },
  },
  QUEUES,
)

export type PodQueue = keyof typeof QUEUES

export const QUEUE_NAMES: readonly PodQueue[] = [
  'mail.send',
  'mail.short',
  'mail.pulse',
  'tick.check',
  'tick.short',
  'tick.pulse',
  'assets.gc',
]

export const LOST = 'pod.lost'

export interface PodOptions {
  consumes?: boolean
  /** Deadline of a bus query; by default, the same as in production. */
  deadlineMs?: number
}

export function startPod(url: string, handler: JobHandler<object>, { consumes = true, deadlineMs }: PodOptions = {}) {
  /* A pod is production: the mode from the test environment does not apply to it. */
  for (const flag of ['NUXT_WORKERS', 'NUXT_TEST_MODE', 'NUXT_JOBS_SCHEDULE']) delete process.env[flag]
  const jobs = createJobsWithDeadline(
    { name: 'pod', queues: QUEUES, schedules: SCHEDULES, url: () => url, consumes: () => consumes },
    deadlineMs,
  )
  const plugin = jobs.plugin(() => {
    for (const queue of QUEUE_NAMES) void jobs.work(queue, z.object({}), handler)
  })
  /* The only thing the plugin needs from the Nitro app is the close hook. */
  Reflect.apply(plugin, undefined, [{ hooks: { hook: () => {} } }])
  return jobs
}
