import { createJobs, defineQueues, defineSchedules, SCHEDULE_TICK } from '@mttzzz/nuxt-stack/jobs'

const queues = defineQueues({ 'checks.nightly': { ...SCHEDULE_TICK, expireInSeconds: 600 } })

export const jobs = createJobs({
  name: 'fixture',
  queues,
  schedules: defineSchedules({ 'checks.nightly': { cron: '20 2 * * *', missed: 'once' } }, queues),
})
