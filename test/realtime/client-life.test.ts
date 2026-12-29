import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { type Life, type Phase, watchLife } from '../../src/realtime/client/life.ts'
import type { PlaceEvents } from '../../src/realtime/client/place.ts'
import { startPage } from './client-page.ts'

const HOUR = 3_600_000
const MINUTE = 60_000
const PROBE_MS = 5000

let page: ReturnType<typeof startPage>
let life: Life
/** What the machine has done with the connection. */
let calls: string[]
let phases: Phase[]
let backs: string[]
let heardAt: number
let triedAt: number
/** Another life of the same page, in a browser that has locks. */
let begin: (placeOf: Parameters<typeof watchLife>[3]) => Life
/** Until when a stream holds the connection. */
let heldUntil: number

const heard = () => {
  heardAt = page.clock.now()
  life.heard()
}
/** The server pings, as it does every 15 s. */
async function live(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 15_000) {
    await page.pass(Math.min(left, 15_000))
    heard()
  }
}

beforeEach(() => {
  page = startPage()
  calls = []
  phases = []
  backs = []
  heardAt = triedAt = page.clock.now()
  heldUntil = 0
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
  begin = (placeOf) => {
    life?.stop()
    phases.length = 0
    life = watchLife(
      () => link,
      { step: ({ phase }) => phases.push(phase), back: (why) => backs.push(why) },
      page.clock,
      placeOf,
      () => heldUntil,
    )
    life.turned('on', 'websocket')
    return life
  }
  begin(undefined)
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
  await page.pass(25_000)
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

test.each(['freeze', 'pagehide'])(
  '%s in the middle of an attempt: it is not cut off, and made anew if it is old by the return',
  async (event) => {
    const [away, back] = event === 'freeze' ? [page.document, 'resume'] : ([page.window, 'pageshow'] as const)
    life.turned('connecting', 'transport closed')
    page.emit(away, event)
    page.emit(away, back)
    expect(calls).toEqual([])

    page.emit(away, event)
    page.sleep(HOUR)
    page.emit(away, back)
    expect(calls).toEqual(['restart'])
  },
)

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

describe('one place for the tabs of a browser', () => {
  let asked: string[]
  let isMine: boolean
  let events: PlaceEvents
  beforeEach(() => {
    asked = []
    isMine = false
    begin((given) => {
      events = given
      const ask = (what: string, next: boolean) => () => {
        asked.push(what)
        isMine = next
      }
      return {
        isMine: () => isMine,
        take: ask('take', true),
        queue: ask('queue', false),
        leave: ask('leave', false),
      }
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'Notification')
  })
  const allowNotices = () => Object.assign(globalThis, { Notification: { permission: 'granted' } })
  const lose = () => {
    isMine = false
    events.lost()
  }
  const win = () => {
    isMine = true
    events.won()
  }

  test('its holder stays connected out of sight, the others for a minute', async () => {
    page.show(false)
    await live(10 * MINUTE)
    expect(calls).toEqual([])
    lose()
    expect(calls).toEqual(['pause'])
    expect(phases.at(-1)).toBe('parked')

    page.show(true)
    expect(calls).toEqual(['pause', 'resume'])
    life.turned('on', 'websocket')
    page.show(false)
    lose()
    await live(MINUTE - 1000)
    expect(calls).toHaveLength(2)
    await live(2000)
    expect(calls).toEqual(['pause', 'resume', 'pause'])
  })

  test('a tab that is seen keeps its connection without the place, and takes the place when it is turned to', async () => {
    lose()
    await live(10 * MINUTE)
    expect(calls).toEqual([])
    asked.length = 0
    page.emit(page.window, 'focus')
    expect(asked).toEqual(['take'])
  })

  test('no sign of a return wakes a tab that is out of sight', async () => {
    page.show(false)
    lose()
    await live(2 * MINUTE)
    for (const event of ['online', 'focus']) page.emit(page.window, event)
    expect(calls).toEqual(['pause'])
  })

  test('a computer wakes up: the sign comes before the timer, and nothing is connected for a tab nobody sees', () => {
    page.show(false)
    lose()
    page.sleep(HOUR)
    page.emit(page.window, 'online')
    expect(calls).toEqual(['pause'])
  })

  test('the connection of such a tab breaks after a sleep: the SDK does not bring it back', async () => {
    page.show(false)
    lose()
    page.sleep(HOUR)
    life.turned('connecting', 'transport closed')
    await page.settle()
    expect(calls).toEqual(['pause'])
  })

  test('where notices may be shown the tabs out of sight wait for the place, and who gets it connects', async () => {
    page.show(false)
    lose()
    expect(asked).not.toContain('queue')

    page.show(true)
    allowNotices()
    page.show(false)
    lose()
    expect(asked.at(-1)).toBe('queue')
    await live(2 * MINUTE)
    expect(calls).toEqual(['pause'])
    win()
    expect(calls).toEqual(['pause', 'resume'])
  })

  describe('a stream is joined', () => {
    const hold = (ms: number) => {
      heldUntil = ms && page.clock.now() + ms
      life.held()
    }

    test('out of sight it stays connected without the place, until the stream is left', async () => {
      hold(2 * HOUR)
      page.show(false)
      lose()
      await live(10 * MINUTE)
      expect(calls).toEqual([])
      expect(life.isFirst()).toBe(false)
      hold(0)
      expect(calls).toEqual(['pause'])
    })

    test('nobody leaves it: parked when its time is over', async () => {
      hold(5 * MINUTE)
      page.show(false)
      lose()
      await live(5 * MINUTE - 1000)
      expect(calls).toEqual([])
      await live(2000)
      expect(calls).toEqual(['pause'])
    })

    test('joined by a tab that is parked: taken up, but not one that is frozen', () => {
      page.show(false)
      lose()
      page.sleep(HOUR)
      page.emit(page.window, 'online')
      hold(HOUR)
      expect(calls).toEqual(['pause', 'resume'])
      life.turned('on', 'websocket')
      page.emit(page.document, 'freeze')
      hold(HOUR)
      expect(calls).toEqual(['pause', 'resume', 'pause'])
    })

    test('joined after a close for good: tried again at once', () => {
      life.turned('off', '3503 force disconnect')
      hold(HOUR)
      expect(calls).toEqual(['revive'])
    })
  })

  test.each(['freeze', 'pagehide'])('%s: the place is given back and not asked for before the return', (event) => {
    allowNotices()
    asked.length = 0
    page.emit(event === 'freeze' ? page.document : page.window, event)
    page.show(false)
    expect(asked).toEqual(['leave'])
    page.show(true)
    expect(asked).toEqual(['leave', 'take'])
    expect(calls).toEqual(['pause', 'resume'])
  })

  test('closed for good, it gives way to the others until it is connected again', () => {
    asked.length = 0
    life.turned('off', '3503 force disconnect')
    page.show(false)
    page.show(true)
    expect(asked).toEqual(['leave'])
    life.turned('connecting', 'connect called')
    expect(asked).toEqual(['leave', 'take'])
  })
})
