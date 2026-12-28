import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test'

import { type Changed, defineRealtime, type Told } from '../../src/realtime/index.ts'
import { createSender, logger } from '../../src/realtime/send.ts'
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
})
afterAll(() => {
  delete process.env.REALTIME_GATE_URL
  delete process.env.REALTIME_GATE_KEY
  errors.mockRestore()
  warnings.mockRestore()
  return gate.stop()
})

test('a message goes to its circles with the key of the portal, and is counted from the tick it was told in', async () => {
  const realtime = portal()
  void realtime.tell(['group/7', 'user/anna'], 'shifts', { days: ['2030-01-02'] }, { key: 'k1' })
  void realtime.tell('all', 'settings')
  await realtime.idle()

  /* Two calls at once arrive in any order. */
  const isToAll = ({ body }: (typeof gate.requests)[number]): number => Number(body.messages[0].to[0] === 'all')
  expect(gate.requests.toSorted((one, other) => isToAll(one) - isToAll(other))).toEqual([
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
  /* The message is given up after a second, and the attempt to pay for it after one more. */
  await until('the attempt', async () => (gate.requests.length === 2 ? true : undefined))
  await Bun.sleep(1_100)

  const later = await took(
    Promise.all(Array.from({ length: 200 }, (_, id) => realtime.tell(`user/${id}`, 'shifts', { days: [] }))),
  )
  expect(later).toBeLessThan(50)
  expect(gate.requests).toHaveLength(2)

  gate.requests.length = 0
  gate.state.mood = 'up'
  await back()
  expect(gate.requests).toHaveLength(1)
  const [{ to }] = gate.requests[0]!.body.messages
  expect(to).toHaveLength(201)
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

  expect(gate.published()).toEqual(['user/anna,group/7 {"t":"@resync"}', 'all {"t":"settings"}'])
  expect(errors).not.toHaveBeenCalled()
  /* One line for a silence, not one for a message. */
  expect(warnings).toHaveBeenCalledTimes(1)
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

test('the reader of tables: a wrong message is refused alone, and a silent gate is a failure to be repeated', async () => {
  const { deliver } = createSender()
  const messages = ['claims', 'wrong', 'partners'].map((t) => ({ to: ['group/7'] as const, frame: { t } }))
  gate.state.mood = 'strict'
  expect(await deliver(messages)).toEqual(['told', 'refused', 'told'])
  expect(gate.requests.slice(1).map(({ body }) => body.messages.map(({ frame }: any) => frame.t))).toEqual([
    ['claims'],
    ['wrong'],
    ['partners'],
  ])
  expect(errors.mock.calls.map(([message]) => message)).toEqual([
    'шлюз отказал: claims,wrong,partners',
    'шлюз отказал: wrong',
  ])

  gate.state.mood = 503
  expect(await deliver(messages)).toEqual(['lost', 'lost', 'lost'])
  gate.state.mood = 'up'
  gate.requests.length = 0
  await Bun.sleep(700)
  /* The reader sends them again itself. */
  expect(gate.requests).toEqual([])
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

  expect(errors.mock.calls.map(([message]) => message)).toEqual([
    'shifts: такого круга нет, или тема не названа в toAll',
    'shifts: такого круга нет, или тема не названа в toAll',
    'shifts: больше 4096 байт: пошлите отметку, вкладка прочитает сама',
    'не отправлено: shifts',
  ])
  expect(gate.requests).toEqual([])
})

test('the reader of tables is told that there is no room, apart from silence', async () => {
  gate.state.mood = 429
  expect(await createSender().deliver([{ to: ['group/a'], frame: { t: 'claims' } }])).toEqual(['full'])
})
