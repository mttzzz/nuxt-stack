import { createJobs } from '../../src/jobs/index.ts'
import { QUEUES } from './pod.ts'

/* A script that stops the bus, sends a job and forgets about `close`: `bun forgetful-script.ts <database URL>`. */
const jobs = createJobs({ name: 'script', queues: QUEUES, url: () => process.argv[2] ?? '' })
await jobs.stop(1_000)
await jobs.send('mail.send', {})
