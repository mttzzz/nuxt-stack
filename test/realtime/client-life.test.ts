import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { type Life, type Phase, watchLife } from '../../src/realtime/client/life.ts'
import { startPage } from './client-page.ts'

const HOUR = 3_600_000
const PROBE_MS = 5000

let page: ReturnType<typeof startPage>
let life: Life
/** What the machine has done with the connection. */
let calls: string[]
let phases: Phase[]
let backs: string[]
let heardAt: number
let triedAt: number

const heard = () => {
  heardAt = page.clock.now()
  life.heard()
}
/** The server pings, as it does every 25 s. */
async function live(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 25_000) {
    await page.pass(Math.min(left, 25_000))
    heard()
  }
}

beforeEach(() => {
  page = startPage()
  calls = []
  phases = []
  backs = []
  heardAt = triedAt = page.clock.now()
  const did = (what: string) => () => {
    calls.push(what)
    if (what !== 'pause') triedAt = page.clock.now()
  }
  const link = {
    restart: did('restart'),
    pause: did('pause'),
    resume: did('resume'),
    revive: did('revive'),
    probe() {
      calls.push('probe')
      return PROBE_MS
    },
    heardAt: () => heardAt,
    triedAt: () => triedAt,
  }
  life = watchLife(() => link, { step: ({ phase }) => phases.push(phase), back: (why) => backs.push(why) }, page.clock)
  life.turned('on', 'websocket')
})
afterEach(() => {
  life.stop()
  page.stop()
})

describe('after an hour of sleep the socket is dead, whatever the browser says: a new one at once', () => {
  test.each(['focus', 'online', 'pageshow'])('%s', (event) => {
    page.sleep(HOUR)
    page.emit(page.window, event)
    expect(calls).toEqual(['restart'])
    expect(phases).toEqual(['live', 'dialing'])
  })

  test('the events of a waking computer come together: one recovery', () => {
    page.show(false)
    page.sleep(HOUR)
    page.emit(page.window, 'online')
    page.show(true)
    page.emit(page.document, 'resume')
    page.emit(page.window, 'focus')
    expect(calls).toEqual(['restart'])
  })

  test('no event at all: a timer that is late finds it', async () => {
    page.sleep(HOUR)
    await page.pass(5000)
    expect(calls).toEqual(['restart'])
    expect(backs).toEqual(['late timer'])
  })

  test('the clock has been put back: nothing is known', () => {
    page.sleep(-HOUR)
    page.emit(page.window, 'focus')
    expect(calls).toEqual(['restart'])
  })
})

describe('a return within the time of a ping: the server is asked', () => {
  test('it answers: nothing has happened', async () => {
    await page.pass(20_000)
    page.show(false)
    page.show(true)
    expect(phases.at(-1)).toBe('checking')
    heard()
    expect(phases.at(-1)).toBe('live')
    await page.pass(PROBE_MS)
    expect(calls).toEqual(['probe'])
  })

  test('it does not: a new connection, without waiting for the ping', async () => {
    await page.pass(10_000)
    page.emit(page.window, 'online')
    await page.pass(PROBE_MS)
    expect(calls).toEqual(['probe', 'restart'])
  })

  test.each(['pointerdown', 'keydown'])(
    '%s: a person works in the page, asked once in ten seconds at most',
    async (event) => {
      page.emit(page.window, event)
      await page.pass(9000)
      page.emit(page.window, event)
      expect(calls).toEqual([])
      await page.pass(2000)
      page.emit(page.window, event)
      page.emit(page.window, event)
      expect(calls).toEqual(['probe'])
      heard()
      page.emit(page.window, event)
      expect(calls).toEqual(['probe'])
    },
  )

  test('clicks do not cut off an attempt under way', async () => {
    life.turned('connecting', 'transport closed')
    await page.pass(15_000)
    page.emit(page.window, 'pointerdown')
    expect(calls).toEqual([])
  })

  test('heard a moment ago: not even asked', () => {
    page.show(false)
    page.show(true)
    expect(calls).toEqual([])
    expect(backs).toEqual(['visibilitychange'])
  })
})

test('silence is found without anybody coming', async () => {
  await live(60_000)
  expect(calls).toEqual([])
  await page.pass(35_000)
  expect(calls).toEqual(['restart'])
})

test('an attempt that hangs, or waits for its turn, is made anew when somebody comes, a fresh one is left alone', async () => {
  life.turned('connecting', 'transport closed')
  await page.pass(4000)
  page.emit(page.window, 'focus')
  expect(calls).toEqual([])
  await page.pass(2000)
  page.emit(page.window, 'focus')
  expect(calls).toEqual(['restart'])
})

test('frozen or in the cache of the browser: parked, whatever comes meanwhile, and taken up again', async () => {
  page.emit(page.window, 'pagehide')
  page.emit(page.document, 'freeze')
  await page.pass(60_000)
  expect(calls).toEqual(['pause'])
  page.emit(page.document, 'resume')
  life.turned('connecting', 'connect called')
  page.emit(page.window, 'pageshow')
  expect(calls).toEqual(['pause', 'resume'])
  expect(phases).toEqual(['live', 'parked', 'dialing'])
})

test('closed for good: tried again when somebody comes, not more often than every five minutes', async () => {
  life.turned('off', '3503 force disconnect')
  await live(4 * 60_000)
  page.emit(page.window, 'focus')
  expect(calls).toEqual([])
  await live(2 * 60_000)
  page.emit(page.window, 'focus')
  expect(calls).toEqual(['revive'])
})

test('a hidden tab is not woken', async () => {
  page.show(false)
  page.sleep(HOUR)
  await page.pass(60_000)
  expect(calls).toEqual([])
})
