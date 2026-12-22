import { createJobs, defineQueues } from '@mttzzz/nuxt-stack/jobs'

const SPEC = {
  expireInSeconds: 60,
  retentionSeconds: 3_600,
  deleteAfterSeconds: 3_600,
  retryLimit: 0,
  retryDelay: 0,
  retryBackoff: false,
  pollingIntervalSeconds: 0.5,
}

export const jobs = createJobs({
  name: 'fixture',
  queues: defineQueues({ outer: SPEC, inner: SPEC }),
  consumes: () => process.env.FIXTURE_SENDS_ONLY !== '1',
})
