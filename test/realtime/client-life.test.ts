import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { type Watched, watchLife } from '../../src/realtime/client/life.ts'
import { startPage } from './client-page.ts'

let page: ReturnType<typeof startPage>
let stop: () => void
let calls: string[]
let heardAt: number
let triedAt: number
let isOn: boolean

beforeEach(() => {
  page = startPage()
  calls = []
  heardAt = page.clock.now()
  triedAt = page.clock.now()
  isOn = true
  const watched: Watched = {
    isOn: () => isOn,
    heardAt: () => heardAt,
    triedAt: () => triedAt,
    restart() {
      calls.push('restart')
      heardAt = page.clock.now()
      triedAt = page.clock.now()
    },
    pause: () => calls.push('pause'),
    resume: () => calls.push('resume'),
  }
  stop = watchLife(() => watched, page.clock)
  calls.length = 0
})
afterEach(() => {
  stop()
  page.stop()
})
const restarts = () => calls.filter((call) => call === 'restart').length

describe('after an hour of sleep the socket is dead, whatever the browser says', () => {
  test.each(['focus', 'online', 'pageshow'])('%s', (event) => {
    page.sleep(3_600_000)
    page.emit(page.window, event)
    expect(restarts()).toBe(1)
    page.emit(page.window, event)
    expect(restarts()).toBe(1)
  })

  test('the tab is shown', () => {
    page.show(false)
    page.sleep(3_600_000)
    page.show(true)
    expect(restarts()).toBe(1)
  })

  test('no event at all: a timer finds it within ten seconds', async () => {
    page.sleep(3_600_000)
    await page.pass(10_000)
    expect(restarts()).toBe(1)
  })

  test('the clock has been put back: nothing is known, so it is made anew', () => {
    page.sleep(-3_600_000)
    page.emit(page.window, 'focus')
    expect(restarts()).toBe(1)
  })
})

test('a live connection is left alone, whatever happens to the tab', async () => {
  for (let turn = 0; turn < 20; turn += 1) {
    page.show(false)
    await page.pass(20_000)
    heardAt = page.clock.now()
    page.show(true)
    page.emit(page.window, 'focus')
    page.emit(page.window, 'online')
  }
  expect(restarts()).toBe(0)
})

test('a connection that waits for its next attempt is tried at once when a person comes, not while one is under way', async () => {
  isOn = false
  await page.pass(5000)
  page.emit(page.window, 'focus')
  expect(restarts()).toBe(0)
  await page.pass(6000)
  /* The timer is nobody. */
  expect(restarts()).toBe(0)
  page.emit(page.window, 'focus')
  expect(restarts()).toBe(1)
})

test('a frozen page and one in the cache of the browser close it and take it up again', () => {
  page.emit(page.document, 'freeze')
  page.emit(page.document, 'resume')
  page.emit(page.window, 'pagehide')
  page.emit(page.window, 'pageshow')
  expect(calls).toEqual(['pause', 'resume', 'pause', 'resume'])
})

test('a hidden tab is not woken', async () => {
  page.show(false)
  calls.length = 0
  page.sleep(3_600_000)
  await page.pass(60_000)
  expect(calls).toEqual([])
})
