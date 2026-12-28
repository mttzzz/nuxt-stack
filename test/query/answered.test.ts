import { expect, test } from 'bun:test'

import { QueryObserver } from '@tanstack/vue-query'
import { effectScope, nextTick, reactive } from 'vue'

import { isShown } from '../../src/profile/face.ts'
import { createQueryClient, readStateOf, useAnswered } from '../../src/query/index.ts'
import { refused } from '../errors/helpers/fetch-errors.ts'

test('waits for the first answer of every read, a failure too, and never takes it back', async () => {
  const [one, two] = [reactive({ isLoading: true, failureCount: 0 }), reactive({ isLoading: true, failureCount: 0 })]
  const scope = effectScope()
  const isAnswered = scope.run(() =>
    useAnswered(
      { isLoading: () => one.isLoading, failureCount: () => one.failureCount },
      { isLoading: () => two.isLoading, failureCount: () => two.failureCount },
    ),
  )!
  one.isLoading = false
  await nextTick()
  expect(isAnswered.value).toBe(false)
  two.failureCount = 1
  await nextTick()
  expect(isAnswered.value).toBe(true)
  /* The next attempt of the failed one. */
  Object.assign(two, { isLoading: true, failureCount: 0 })
  await nextTick()
  expect(isAnswered.value).toBe(true)
  scope.stop()
})

test('reads that are there already, or switched off, are not waited for', () => {
  expect(useAnswered({ isLoading: false, failureCount: 0 }).value).toBe(true)
  expect(useAnswered().value).toBe(true)
})

/* Why `isPending` will not do: what the library does with a read that has failed and is tried anew. */
test('a failed read without data is pending again at the next attempt', async () => {
  const client = createQueryClient({
    staleTime: 0,
    refetchOnReturn: false,
    defaultOptions: { queries: { retryDelay: 0 } },
  })
  const observer = new QueryObserver(client, {
    queryKey: ['devices'],
    queryFn: () => Promise.reject(new Error('no')),
    retry: false,
  })
  const seen: string[] = []
  const stop = observer.subscribe(({ status }) => seen.push(status))
  await observer.refetch()
  await observer.refetch()
  stop()
  client.clear()
  expect(seen.join()).toContain('error,pending')
})

/* A refusal, «Повторить», an outage that is waited out by retries, and the answer at last. */
test('a section of the profile says something at every step of a read, up to its data', async () => {
  const answers = [refused(403, {}), refused(503, {}), refused(503, {}), 'devices']
  const client = createQueryClient({
    staleTime: 0,
    refetchOnReturn: false,
    defaultOptions: { queries: { retryDelay: 0 } },
  })
  const observer = new QueryObserver(client, {
    queryKey: ['devices'],
    queryFn: () => {
      const answer = answers.shift()
      return typeof answer === 'string' ? Promise.resolve(answer) : Promise.reject(answer!)
    },
  })
  const steps: string[] = []
  const say = ({ data, error }: { data: unknown; error: unknown }): void => {
    const state = readStateOf({ data, error, refetch: () => 'again' }, 'Не загрузились')
    if (data === undefined) expect(isShown({ id: 'devices', title: '', icon: '', rows: [], ...state })).toBe(true)
    const step = state.failure?.text ?? (state.isLoading ? 'waits' : 'data')
    if (steps.at(-1) !== step) steps.push(step)
  }
  const stop = observer.subscribe(say)
  say(observer.getCurrentResult())
  await observer.refetch()
  await observer.refetch()
  stop()
  client.clear()
  expect(answers).toEqual([])
  expect(steps).toEqual(['waits', 'Не загрузились', 'waits', 'data'])
})

test('data that are there outlive a failure; words may be left to the strip', () => {
  const retry = (): string => 'again'
  const error = new Error('no')
  expect(readStateOf({ data: [], error, refetch: retry }, 'Нет')).toEqual({})
  expect(readStateOf({ data: undefined, error, refetch: retry }, () => undefined)).toEqual({ isLoading: true })
  const { failure } = readStateOf({ data: undefined, error, refetch: retry }, (reason) => String(reason))
  expect([failure?.text, failure?.retry()]).toEqual(['Error: no', 'again'])
})
