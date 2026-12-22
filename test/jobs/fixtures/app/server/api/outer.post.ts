import { defineHandler } from 'nitro/h3'

import { jobs } from '../utils/jobs'

export default defineHandler(async () => ({ id: await jobs.send('outer', {}) }))
