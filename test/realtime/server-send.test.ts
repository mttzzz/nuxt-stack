import { afterAll, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test'

import { integer, pgTable } from 'drizzle-orm/pg-core'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import { type Changed, defineRealtime, type Told, type Visitor } from '../../src/realtime/index.ts'
import { CALL_MS, DELIVER_MS } from '../../src/realtime/patience.ts'
import { createSender, logger } from '../../src/realtime/send.ts'
import { startStats } from '../../src/realtime/stats.ts'
import { until } from '../jobs/until.ts'
import { startFakeGate } from './server-gate.ts'

interface Topics {
  shifts: Changed<{ days: string[] }>
  settings: Changed
  notice: Told<{ title: string }>
}

const gate = startFakeGate()
const errors = spyOn(logger, 'error').mockImplementation(() => {})
const warnings = spyOn(logger, 'warn').mockImplementation(() => {})
const notes = spyOn(logger, 'info').mockImplementation(() => {})

const portal = () => defineRealtime<Topics, 'settings'>({ toAll: { settings: 'the menu of everybody' } })

const took = async (work: Promise<unknown>): Promise<number> => {
  const started = performance.now()
  await work
  return performance.now() - started
}
const back = () =>
  until('the debt', async () => (gate.published().some((line) => line.includes('@resync')) ? true : undefined))

beforeEach(() => {
  process.env.REALTIME_GATE_URL = `${gate.url}/`
  process.env.REALTIME_GATE_KEY = 'key-of-a-test'
  gate.state.mood = 'up'
  gate.requests.length = 0
  errors.mockClear()
  warnings.mockClear()
  notes.mockClear()
})
afterAll(() => {
  delete process.env.REALTIME_GATE_URL
  delete process.env.REALTIME_GATE_KEY
  errors.mockRestore()
  warnings.mockRestore()
  notes.mockRestore()
  return gate.stop()
})

test('a message goes to its circles with the key of the portal, and is counted from the tick it was told in', async () => {
  const realtime = portal()
  void realtime.tell(['group/7', 'user/anna'], 'shifts', { days: ['2030-01-02'] }, { key: 'k1' })
  void realtime.tell('all', 'settings')
  await realtime.idle()

  /* Two calls at once: nobody promises which comes first. */
  const topicOf = ({ body }: (typeof gate.requests)[number]): string => body.messages[0].frame.t
  expect(gate.requests.toSorted((one, other) => topicOf(other).localeCompare(topicOf(one)))).toEqual([
    {
      call: 'publish',
      key: 'Bearer key-of-a-test',
      body: {
        messages: [
          {
            to: ['group/7', 'user/anna'],
            frame: { t: 'shifts', d: { days: ['2030-01-02'] }, i: expect.any(String) },
            key: 'k1',
          },
        ],
      },
    },
    {
      call: 'publish',
      key: 'Bearer key-of-a-test',
      body: { messages: [{ to: ['all'], frame: { t: 'settings' }, key: expect.any(String) }] },
    },
  ])
})

test('a silent gate holds the caller for 150 ms, then not at all, and gets one attempt instead of every message', async () => {
  const realtime = portal()
  gate.state.mood = 'silent'
  const first = await took(realtime.tell('group/7', 'shifts', { days: [] }))
  expect(first).toBeGreaterThan(140)
  expect(first).toBeLessThan(250)
  /* The message is given up, and after it the attempt to pay for it. */
  await until('the attempt', async () => (gate.requests.length === 2 ? true : undefined))
  await Bun.sleep(CALL_MS + 100)

  const later = await took(
    Promise.all(Array.from({ length: 200 }, (_, id) => realtime.tell(`user/${id}`, 'shifts', { days: [] }))),
  )
  expect(later).toBeLessThan(50)
  expect(gate.requests).toHaveLength(2)

  gate.requests.length = 0
  gate.state.mood = 'up'
  await back()
  expect(gate.requests).toHaveLength(1)
  /* The first was sent once and goes with its own key: if it has got through after all, nothing is written. */
  expect(gate.requests[0]!.body.messages.map(({ to }: any) => to.length)).toEqual([1, 200])
})

test('what was lost is owed once for each circle, a mark of everybody as it was', async () => {
  const realtime = portal()
  gate.state.mood = 503
  await Promise.all([
    realtime.tell('user/anna', 'notice', { title: 'Готово' }),
    realtime.tell(['user/anna', 'group/7'], 'shifts', { days: [] }),
    realtime.tell('all', 'settings'),
    realtime.tell('all', 'settings'),
  ])
  gate.requests.length = 0
  gate.state.mood = 'up'
  await back()
  await realtime.idle()

  expect(gate.published().toSorted()).toEqual([
    'all {"t":"settings"}',
    'group/7 {"t":"@resync"}',
    'user/anna {"t":"@resync"}',
  ])
  expect(errors).not.toHaveBeenCalled()
  /* One line for a silence, not one for a message, and no alarm: a gate that is being replaced is back in seconds. */
  expect(notes).toHaveBeenCalledTimes(1)
  expect(warnings).not.toHaveBeenCalled()
})

test('a silence of more than a minute is an alarm', async () => {
  const realtime = portal()
  gate.state.mood = 503
  const start = Date.now()
  try {
    for (const seconds of [0, 40, 80]) {
      setSystemTime(start + seconds * 1000)
      const from = gate.requests.length
      void realtime.tell('group/7', 'shifts', { days: [] })

      await until('a call', async () => (gate.requests.length > from ? true : undefined))

      await Bun.sleep(50)
      if (seconds < 60) expect(warnings).not.toHaveBeenCalled()
    }
    expect(warnings).toHaveBeenCalledTimes(1)
  } finally {
    setSystemTime()
    gate.state.mood = 'up'
    await realtime.idle()
  }
})

test('a message lost while the debt is being paid is a debt of its own', async () => {
  const realtime = portal()
  gate.state.mood = 503
  await realtime.tell('group/7', 'shifts', { days: [] })
  gate.requests.length = 0
  gate.state.mood = 'silent'
  await until('the attempt', async () => (gate.requests.length === 1 ? true : undefined))
  gate.state.mood = 503
  await realtime.tell('group/8', 'shifts', { days: [] })
  gate.state.mood = 'up'
  gate.requests.length = 0
  await back()
  await realtime.idle()
  expect(gate.published().join('\n')).toContain('group/7')
  expect(gate.published().join('\n')).toContain('group/8')
})

test('a debt to more circles than people have is one word to everybody', async () => {
  const realtime = portal()
  gate.state.mood = 503
  await realtime.tell(
    Array.from({ length: 1_001 }, (_, id) => `user/${id}` as const),
    'shifts',
    { days: [] },
  )
  gate.requests.length = 0
  gate.state.mood = 'up'
  await back()
  expect(gate.published()).toEqual(['all {"t":"@resync"}'])
})

test('a long list goes in calls the gate takes', async () => {
  const realtime = portal()
  await realtime.tell(
    Array.from({ length: 2_500 }, (_, id) => `user/${id}` as const),
    'shifts',
    { days: [] },
  )
  expect(gate.requests.map(({ body }) => body.messages.map(({ to }: { to: string[] }) => to.length))).toEqual([
    [1_000],
    [1_000],
    [500],
  ])
})

describe('changes of tables', () => {
  const mark = (t: string, to: readonly `group/${string}`[] = ['group/7']) => ({ to, frame: { t } })
  const keys = (): string[] =>
    gate.requests.flatMap(({ body }) => body.messages.map(({ key, frame }: any) => `${frame.t} ${key}`))

  test('a wrong message is refused alone', async () => {
    gate.state.mood = 'strict'
    const fates = await createSender().deliver(['claims', 'wrong', 'partners'].map((t) => mark(t)))
    expect(fates).toEqual(['told', 'refused', 'told'])
    expect(errors.mock.calls.map(([message]) => message)).toEqual([
      'шлюз отказал: claims,wrong,partners',
      'шлюз отказал: wrong',
    ])
  })

  test('what is lost is said again by the same key, what was told is not', async () => {
    let left = 2
    gate.state.mood = ({ frame }) => frame.t !== 'claims' || left-- <= 0
    expect(await createSender().deliver([mark('claims'), mark('partners')])).toEqual(['told', 'told'])
    const said = keys().toSorted()
    expect(said.map((line) => line.split(' ')[0])).toEqual(['claims', 'claims', 'claims', 'partners'])
    expect(new Set(said).size).toBe(2)
    expect(said.join()).not.toContain('undefined')
  })

  test('a key of the reader goes with every part of a long list', async () => {
    const to = Array.from({ length: 1_500 }, (_, id) => `group/${id}` as const)
    expect(await createSender().deliver([{ ...mark('claims', to), key: 'k1' }])).toEqual(['told'])
    expect(keys()).toEqual(['claims k1', 'claims k1'])
  })

  test('no room for a bulk: what goes to everybody gets through beside it, and nothing is said twice', async () => {
    gate.state.mood = ({ to }) => (to.includes('all') ? true : 429)
    const messages = [mark('claims'), { to: ['all'] as const, frame: { t: 'settings' } }, mark('partners')]
    expect(await createSender().deliver(messages)).toEqual(['full', 'told', 'full'])
    expect(gate.requests).toHaveLength(2)
  })

  test('a silent gate has its time and no more; nothing is owed, the reader says it again itself', async () => {
    gate.state.mood = 'silent'
    const { deliver } = createSender()
    const startedAt = performance.now()
    expect(await deliver([mark('claims')])).toEqual(['lost'])
    expect(performance.now() - startedAt).toBeLessThan(DELIVER_MS + 100)
    expect(gate.requests).toHaveLength(2)
    gate.requests.length = 0
    gate.state.mood = 'up'
    await Bun.sleep(700)
    expect(gate.requests).toEqual([])
  })

  /* A key that is being changed, a gate of an earlier version: another pod may be let in. */
  test.each([401, 403, 404])('a gate that does not let this pod in, %d: lost at once and loudly', async (status) => {
    gate.state.mood = status
    expect(await createSender().deliver([mark('claims')])).toEqual(['lost'])
    expect(gate.requests).toHaveLength(1)
    expect(errors.mock.calls.map(([message]) => message)).toEqual(['шлюз отказал: claims'])
  })
})

test('a debt for which there is no room becomes one word to everybody, and new messages go on', async () => {
  const realtime = portal()
  gate.state.mood = ({ to }) => (to.includes('all') || to.includes('group/7') ? true : 429)
  await realtime.tell(['user/anna', 'user/boris'], 'shifts', { days: [] })
  await Bun.sleep(700)
  await realtime.tell('group/7', 'shifts', { days: [] })
  expect(gate.published().filter((line) => line.startsWith('group/7'))).toHaveLength(1)
  await until('everybody', async () => (gate.published().includes('all {"t":"@resync"}') ? true : undefined))
  await realtime.idle()
})

test('a repeat of what was lost carries its key; of two losses in one circle a key of its own', async () => {
  const realtime = portal()
  gate.state.mood = 503
  await Promise.all([
    realtime.tell('user/anna', 'notice', { title: 'Готово' }, { key: 'k1' }),
    realtime.tell('user/boris', 'notice', { title: 'Готово' }, { key: 'k2' }),
    realtime.tell('user/boris', 'notice', { title: 'Готово' }, { key: 'k3' }),
  ])
  gate.requests.length = 0
  gate.state.mood = 'up'
  await back()
  const key = Object.fromEntries(
    gate.requests[0]!.body.messages.map((message: any) => [message.to.join(), message.key]),
  )
  expect(key).toEqual({ 'user/anna': 'k1', 'user/boris': expect.any(String) })
  expect(['k1', 'k2', 'k3']).not.toContain(key['user/boris'])
})

test('a silent gate: whoever asks for a crowd one after another waits once, and hears again when it is back', async () => {
  const realtime = portal()
  gate.state.mood = 'silent'
  const ms = await took(
    (async () => {
      for (let id = 0; id < 1_500; id += 1) expect(await realtime.isPresent(`p${id}`)).toBeUndefined()
    })(),
  )
  expect(ms).toBeLessThan(1_300)
  expect(gate.requests).toHaveLength(1)
  gate.state.mood = 'up'
  await until('an answer', async () => realtime.isPresent('anna'))
})

test('a circle that is none is left out of the pass, and the log says so once', async () => {
  const realtime = defineRealtime({ circles: () => ['group/two words' as const, 'item/claims/7', 'group/7'] })
  const visitor = { user: { id: 'anna' }, session: { id: 's1' } } as Visitor
  await realtime.positions(visitor)
  await realtime.positions(visitor)
  expect(gate.requests.map(({ body }) => body.circles)).toEqual(
    [1, 2].map(() => ['all', 'user/anna', 'session/s1', 'group/7']),
  )
  await realtime.move('anna', { join: ['group/two words', 'group/8'], leave: ['group/7'] })
  expect(gate.requests.at(-1)!.body).toEqual({ user: 'anna', join: ['group/8'], leave: ['group/7'] })
  expect(errors.mock.calls.map(([message]) => message.split(':')[0])).toEqual(['circles', 'move'])
})

test('a refusal is a defect of the portal: loud, once, and not sent again', async () => {
  const realtime = portal()
  gate.state.mood = 422
  await realtime.tell('group/7', 'shifts', { days: [] })
  await realtime.tell('group/7', 'shifts', { days: [] })
  gate.state.mood = 'up'
  await realtime.idle()
  await Bun.sleep(700)

  expect(gate.requests).toHaveLength(2)
  expect(errors.mock.calls.map(([message]) => message)).toEqual(['шлюз отказал: shifts'])
})

test('sessions that have ended are closed when the gate is back, a move that was lost is a new connection', async () => {
  const realtime = portal()
  gate.state.mood = 503
  await realtime.end(['anna', 'boris', 'anna'])
  await realtime.move('vera', { join: ['group/7'], leave: ['group/8'] })
  gate.requests.length = 0
  gate.state.mood = 'up'
  await until('the three', async () => (gate.requests.length >= 3 ? true : undefined))
  await realtime.idle()

  expect(gate.requests.map(({ call, body }) => `${call} ${body.user}`)).toEqual([
    'disconnect anna',
    'disconnect boris',
    'disconnect vera',
  ])
})

test('what may not be sent is found without a gate, and nothing is thrown', async () => {
  delete process.env.REALTIME_GATE_URL
  const realtime = defineRealtime<Record<string, object>, 'settings'>({ toAll: { settings: 'the menu of everybody' } })
  const loop: { self?: object } = {}
  loop.self = loop

  await realtime.tell('all' as 'user/anna', 'shifts', {})
  await realtime.tell(['group/a b', 'group/7'] as const, 'shifts', {})
  await realtime.tell('group/7', 'shifts', { text: 'ы'.repeat(2_048) })
  await realtime.tell('group/7', 'shifts', loop)

  /* Once an hour for a topic, however often it is told. */
  expect(errors.mock.calls.map(([message]) => message)).toEqual([
    'shifts: такого круга нет, или тема не названа в toAll',
    'shifts: больше 4096 байт: пошлите отметку, вкладка прочитает сама',
    'не отправлено: shifts',
  ])
  expect(gate.requests).toEqual([])
})

describe('the metrics', () => {
  const sums = (): Record<string, number[]> =>
    Object.fromEntries(gate.requests.flatMap(({ call, body }) => (call === 'stats' ? body.sums : [])))

  test('no room is no loss, a repeat is a call of its own, a debt that was paid is one order to read again', async () => {
    const stop = startStats({ url: gate.url, key: 'k' })
    const { deliver, send, idle } = createSender()
    const mark = [{ to: ['group/7'] as const, frame: { t: 'claims' } }]
    gate.state.mood = 429
    expect(await deliver(mark)).toEqual(['full'])
    gate.state.mood = 401
    expect(await deliver(mark)).toEqual(['lost'])
    gate.state.mood = 422
    expect(await deliver(mark)).toEqual(['refused'])
    let left = 2
    gate.state.mood = () => (left-- > 0 ? 503 : true)
    expect(await deliver(mark, undefined, new Map([['claims', 40]]))).toEqual(['told'])
    /* What is said again is older by then. */
    const ages = gate.requests.slice(-3).map(({ body }) => body.messages[0].age)
    expect(ages[0]).toBeWithin(40, 60)
    expect(ages[2]).toBeGreaterThan(ages[1])
    gate.state.mood = 503
    await send(['group/7'], { t: 'shifts' })
    gate.state.mood = 'up'
    await idle()
    await stop()
    expect(sums()).toMatchObject({
      'calls_lost full': [1],
      'calls_lost barred': [1],
      'calls_lost refused': [1],
      'calls_lost silent': [3],
      'resyncs debt': [1],
    })
  })

  test('a pod that cannot prove within a second that its memory is not old drops it, and that is counted', async () => {
    const claims = pgTable('claims', { id: integer('id').primaryKey() })
    const isBack = Promise.withResolvers<never>()
    isBack.promise.catch(() => {})
    const silent = (): Promise<never> => isBack.promise
    const realtime = defineRealtime<Topics>({
      tables: defineTables({ claims: watch(claims, ['id'], () => ['all']) }),
      db: { execute: silent, transaction: silent } as any,
    })
    const heard: unknown[] = []
    realtime.onRows('claims', (ids) => void heard.push(ids))
    realtime.start()
    expect(await took(realtime.caughtUp())).toBeWithin(990, 1_200)
    expect(heard.at(-1)).toBeUndefined()
    isBack.reject(new Error('the connection is lost'))
    await realtime.stop()
    expect(sums().memory_drops).toEqual([1])
  })
})
