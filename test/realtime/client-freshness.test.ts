import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { focusManager, type QueryClient, QueryObserver } from '@tanstack/vue-query'

import { createQueryClient } from '../../src/query/index.ts'
import { trustConnection } from '../../src/realtime/client/freshness.ts'

/* How long the data of a live query are trusted while the connection is on. */

const MINUTE = 60_000
const START = Date.parse('2030-01-01T10:00:00Z')

let client: QueryClient
const stops: (() => void)[] = []

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  client.clear()
  client.unmount()
  focusManager.setFocused(undefined)
  setSystemTime()
})

/** A page with the query, and how often it was read. */
function open({
  outside,
  isLate = false,
  ...options
}: { staleTime?: number; refetchOnReturn?: boolean; outside?: string; isLate?: boolean } = {}): {
  show: () => void
  reads: () => number
} {
  setSystemTime(START)
  client = createQueryClient({ staleTime: 0, refetchOnReturn: true, retries: 0, ...options })
  client.mount()
  const trust = () =>
    stops.push(trustConnection(client, { isSure: () => true, isComing: () => false, isReturning: () => false }))
  if (!isLate) trust()
  let count = 0
  const queryFn = () => Promise.resolve((count += 1))
  const show = (): void => {
    stops.push(
      new QueryObserver(client, { queryKey: ['list'], queryFn, meta: { live: ['orders'], outside } }).subscribe(
        () => {},
      ),
    )
  }
  show()
  if (isLate) trust()
  return { show, reads: () => count }
}

async function comeBack(minutes: number): Promise<void> {
  await Bun.sleep(5)
  setSystemTime(START + minutes * MINUTE)
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await Bun.sleep(5)
}

test('a return and a page opened again read nothing for ten minutes, then once', async () => {
  const { show, reads } = open()
  await comeBack(9)
  show()
  await Bun.sleep(5)
  expect(reads()).toBe(1)
  /* A table that `live` has forgotten has sent no mark. */
  await comeBack(11)
  expect(reads()).toBe(2)
  await comeBack(12)
  expect(reads()).toBe(2)
})

test('what was on the screen before the connection is trusted like the rest', async () => {
  const { reads } = open({ isLate: true })
  await comeBack(9)
  expect(reads()).toBe(1)
  await comeBack(11)
  expect(reads()).toBe(2)
})

test('a page opened again after them reads as well', async () => {
  const { show, reads } = open({ refetchOnReturn: false })
  await comeBack(11)
  expect(reads()).toBe(1)
  show()
  await Bun.sleep(5)
  expect(reads()).toBe(2)
})

test('an answer that is also made of something outside goes by the rules of the project', async () => {
  const { show, reads } = open({ outside: 'the balance is asked of the bank' })
  await comeBack(1)
  expect(reads()).toBe(2)
  show()
  await Bun.sleep(5)
  expect(reads()).toBe(3)
})

test('a longer rule of the project stands', async () => {
  const { reads } = open({ staleTime: 60 * MINUTE })
  await comeBack(30)
  expect(reads()).toBe(1)
})
