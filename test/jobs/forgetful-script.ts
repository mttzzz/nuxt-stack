import { createJobs } from '../../src/jobs/index.ts'
import { QUEUES } from './pod.ts'

/* Скрипт, который останавливает шину, ставит задачу и про `close` не помнит: `bun forgetful-script.ts <адрес базы>`. */
const jobs = createJobs({ name: 'script', queues: QUEUES, url: () => process.argv[2] ?? '' })
await jobs.stop(1_000)
await jobs.send('mail.send', {})
