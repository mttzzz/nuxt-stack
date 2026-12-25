import { SCHEDULE_TICK_DATA } from '@mttzzz/nuxt-stack/jobs'
import { defineHandler } from 'nitro/h3'

import { jobs } from '../utils/jobs'

/* Тик, каким его кладёт расписание. */
export default defineHandler(async () => ({ id: await jobs.send('checks.nightly', SCHEDULE_TICK_DATA) }))
