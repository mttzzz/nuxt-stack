import { expect, test } from 'bun:test'

import { QueryObserver } from '@tanstack/vue-query'
import { effectScope, nextTick, reactive } from 'vue'

import { createQueryClient, useAnswered } from '../../src/query/index.ts'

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
