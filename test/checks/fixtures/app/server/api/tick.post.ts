import { SCHEDULE_TICK_DATA } from '@mttzzz/nuxt-stack/jobs'
import { defineHandler } from 'nitro/h3'

import { jobs } from '../utils/jobs'

/* A tick as the schedule puts it into the queue. */
export default defineHandler(async () => ({ id: await jobs.send('checks.nightly', SCHEDULE_TICK_DATA) }))
