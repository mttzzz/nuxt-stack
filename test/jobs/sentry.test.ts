import { afterAll, afterEach, beforeEach, expect, it } from 'bun:test'

import type { JobHandler } from '../../src/jobs/index.ts'
import { createLogger } from '../../src/sentry/runtime/logger.ts'
import { startSdk } from '../sentry/helpers/sdk.ts'
import { openTestDatabase, reaches, reinstallPgBossSchema } from './database.ts'
import { captureLogs } from './logs.ts'
import { LOST, type PodQueue, startPod } from './pod.ts'

/* What Sentry gets about failed jobs: by the fingerprint it decides whether this is a new issue or one
   more event in an open one. */

const database = await openTestDatabase(79)
const logs = captureLogs()
const sdk = startSdk({})

let live: ReturnType<typeof startPod>
let handler: JobHandler<object>
beforeEach(async () => {
  await reinstallPgBossSchema(database)
  logs.clear()
  live = startPod(database.url, (body, job) => handler(body, job))
  await logs.attached([LOST])
  await sdk.take()
})
afterEach(() => live.close(1_000))
afterAll(async () => {
  await sdk.stop()
  await database.client.end()
})

const readFailures = async () => (await live.get()).drain(LOST)

async function fails(queue: PodQueue, body: object = {}): Promise<void> {
  await reaches(database, await live.send(queue, body), 'failed')
  await readFailures()
}

const fingerprints = async (): Promise<(string[] | undefined)[]> =>
  (await sdk.take()).map(({ fingerprint }) => fingerprint)

it('две очереди упали с одной причиной — два issue', async () => {
  handler = () => Promise.reject(new Error('сервер не отвечает'))

  await fails('mail.send')
  await fails('mail.pulse')

  expect(await fingerprints()).toEqual([
    ['jobs', 'mail.send', 'failed'],
    ['jobs', 'mail.pulse', 'failed'],
  ])
})

it('задачи одной очереди с разными id и причинами — один issue', async () => {
  handler = (_body, { id }) => Promise.reject(new Error(`отказ по задаче ${id}`))

  await fails('mail.send')
  await fails('mail.send')

  const [first, second, ...rest] = await sdk.take()
  expect(rest).toEqual([])
  expect(first?.extra).not.toEqual(second?.extra)
  expect([first?.fingerprint, second?.fingerprint]).toEqual([
    ['jobs', 'mail.send', 'failed'],
    ['jobs', 'mail.send', 'failed'],
  ])
})

it('неудача, тело не по схеме и потеря одной очереди — три разных issue', async () => {
  handler = () => Promise.reject(new Error('отказ'))
  await fails('mail.send')
  await fails('mail.send', [])
  /* The outcome was not written by the handler. */
  handler = () => Promise.withResolvers<void>().promise
  const id = await live.send('mail.send', {})
  await reaches(database, id, 'active')
  await (await live.get()).fail('mail.send', id ?? '')
  await readFailures()

  expect(await fingerprints()).toEqual([
    ['jobs', 'mail.send', 'failed'],
    ['jobs', 'mail.send', 'invalid'],
    ['jobs', 'mail.send', 'lost'],
  ])
})

it('посторонняя запись между двумя неудачами разом и сразу после них отпечатка не получает', async () => {
  const stranger = createLogger('stranger')
  const release = Promise.withResolvers<void>()
  handler = () => Promise.reject(new Error('отказ'))
  const jobs = await Promise.all([live.send('mail.send', {}), live.send('mail.pulse', {})])
  await Promise.all(jobs.map((id) => reaches(database, id, 'failed')))

  /* Sits in the microtask queue while the copies are being read. */
  void release.promise.then(() => stranger.error('посторонняя'))
  const reading = readFailures()
  release.resolve()
  await reading
  stranger.error('посторонняя')

  const events = await sdk.take()
  const strangers = events.filter(({ message }) => message === '[stranger] посторонняя')
  expect(strangers.map(({ fingerprint }) => fingerprint)).toEqual([undefined, undefined])
  expect(events.flatMap(({ fingerprint = [] }) => fingerprint).toSorted()).toEqual(
    ['jobs', 'mail.send', 'failed', 'jobs', 'mail.pulse', 'failed'].toSorted(),
  )
})
