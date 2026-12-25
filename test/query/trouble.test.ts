import { afterEach, beforeEach, expect, jest, test } from 'bun:test'

import { QueryObserver } from '@tanstack/vue-query'

import { type DirectRead, directReads } from '../../src/errors/direct-reads.ts'
import { createQueryClient } from '../../src/query/index.ts'
import { type ReadTrouble, readTrouble } from '../../src/query/trouble.ts'
import { refused } from '../errors/helpers/fetch-errors.ts'

/* The deadlines the banner promises, to the second: in a browser the page clock also runs on its own. */

beforeEach(() => {
  jest.useFakeTimers()
  Object.assign(globalThis, { document: { visibilityState: 'visible' } })
})
afterEach(() => {
  jest.useRealTimers()
  directReads.clear()
  Reflect.deleteProperty(globalThis, 'document')
})

async function microtasks(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
}

test.each([
  ['сервер молчит', () => new Promise<never>(() => {}), 10, true],
  ['сервер отказал, а запрос ещё повторяет сам', () => Promise.reject(refused(503, {})), 3, false],
])('%s: срок считают от запроса, а не от первого осмотра', async (_name, queryFn, seconds, isSlow) => {
  const client = createQueryClient({ staleTime: 0, refetchOnReturn: false })
  const observer = new QueryObserver(client, { queryKey: ['orders'], queryFn, retryDelay: 60_000 })
  const leave = observer.subscribe(() => {})
  /* The banner checks once a second, and the first time is one second after the request. */
  let found: ReadTrouble | undefined
  let passed = 0
  while (found === undefined && passed < 30) {
    await microtasks()
    jest.advanceTimersByTime(1000)
    passed += 1
    found = readTrouble(client, found)
  }
  expect([passed, found?.isSlow]).toEqual([seconds, isSlow])
  leave()
})

test.each([
  ['the server is silent', undefined, 10, true],
  ['the server refused and the read goes on by itself', refused(503, {}), 3, false],
])('a table read, %s: the same terms as for a query', async (_name, error, seconds, isSlow) => {
  const client = createQueryClient({ staleTime: 0, refetchOnReturn: false })
  let asking: ReturnType<NonNullable<DirectRead['asking']>> = { since: Date.now(), error }
  const read = { error: () => undefined, hasData: () => false, asking: () => asking, retry: async () => {} }
  directReads.add(read)
  let found: ReadTrouble | undefined
  let passed = 0
  while (found === undefined && passed < 30) {
    jest.advanceTimersByTime(1000)
    passed += 1
    found = readTrouble(client, found)
  }
  expect([passed, found?.isSlow]).toEqual([seconds, isSlow])

  /* Asked anew: what has been said stays until the answer. */
  asking = { since: Date.now() }
  jest.advanceTimersByTime(1000)
  found = readTrouble(client, found)
  expect(found?.isSlow).toBe(isSlow)
  asking = undefined
  expect(readTrouble(client, found)).toBeUndefined()
})
