import { expect, it, mock } from 'bun:test'

/* Юниты проектов подменяют `/logger` одним `createLogger`. Всё прочее в подмене — undefined, и шина, взявшая оттуда что-то ещё, упала
   бы на старте. */
it('шина стартует и с подменённым логгером: отказывает только база', async () => {
  const silent = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
  await mock.module('../../src/sentry/runtime/logger.ts', () => ({ createLogger: () => silent }))
  const { createJobs } = await import('../../src/jobs/index.ts')

  const jobs = createJobs({ name: 'my-app', queues: {}, url: () => 'postgres://user:password@127.0.0.1:1/db' })

  await expect(jobs.get()).rejects.toMatchObject({ code: 'ERR_POSTGRES_CONNECTION_REFUSED' })
})
