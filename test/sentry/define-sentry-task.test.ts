import { afterAll, expect, mock, spyOn, test } from 'bun:test'

import { startSdk, titlesOf } from './helpers/sdk.ts'

/* Настоящий `nitro/task` существует только внутри сборки. */
void mock.module('nitro/task', () => ({ defineTask: (task: unknown) => task }))
const { defineSentryTask } = await import('../../src/sentry/runtime/define-sentry-task.ts')

const sdk = startSdk({})
afterAll(() => sdk.stop())

async function runTask(run: () => Promise<Record<string, unknown>>): Promise<unknown> {
  const task = defineSentryTask({ meta: { name: 'sync', description: 'Обмен' }, run })
  return await task.run({ name: 'sync', payload: {}, context: {} })
}

test('успех — данные задачи', async () => {
  expect(await runTask(async () => ({ updated: 5 }))).toEqual({ result: 'success', updated: 5 })
  expect(await sdk.take()).toEqual([])
})

test('сбой — issue с именем задачи, а планировщик получает результат, не исключение', async () => {
  spyOn(console, 'error').mockImplementation(() => {})
  expect(await runTask(() => Promise.reject(new RangeError('источник молчит')))).toEqual({
    result: 'error',
    message: 'источник молчит',
  })
  const events = await sdk.take()

  expect(titlesOf(events)).toEqual(['RangeError: источник молчит'])
  expect(events[0]?.tags).toEqual({ source: 'task:sync' })
})
