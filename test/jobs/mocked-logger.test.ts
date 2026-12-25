import { expect, it, mock } from 'bun:test'

/* Project unit tests replace `/logger` with `createLogger` alone. Everything else in the mock is undefined,
   and a bus that used anything else from there would crash on startup. */
it('шина стартует и с подменённым логгером: отказывает только база', async () => {
  const silent = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
  await mock.module('../../src/sentry/runtime/logger.ts', () => ({ createLogger: () => silent }))
  const { createJobs } = await import('../../src/jobs/index.ts')

  const jobs = createJobs({ name: 'my-app', queues: {}, url: () => 'postgres://user:password@127.0.0.1:1/db' })

  await expect(jobs.get()).rejects.toMatchObject({ code: 'ERR_POSTGRES_CONNECTION_REFUSED' })
})
