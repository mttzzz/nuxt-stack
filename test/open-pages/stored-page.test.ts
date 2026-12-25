import { afterEach, beforeEach, expect, jest, mock, test } from 'bun:test'

import { storedPage } from '../../src/open-pages/stored-page.ts'

/* One page for all guests. The tests here use their own clock: lifetimes are checked exactly,
   however busy the machine is. */

const HTML = '<input>'

beforeEach(() => {
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
})

/** Let everything that is already ready run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve()
  }
}
async function pass(ms: number): Promise<void> {
  jest.advanceTimersByTime(ms)
  await settle()
}

/** A render that the test finishes. */
function drawing() {
  const calls: PromiseWithResolvers<string>[] = []
  const draw = mock(() => {
    const call = Promise.withResolvers<string>()
    calls.push(call)
    return call.promise
  })
  const onFailure = mock((_error: unknown) => {})
  const get = storedPage(draw, onFailure)
  /* What the guest got; `'ждёт'`: no response yet. */
  const guest = (): { got: string | undefined } => {
    const visit: { got: string | undefined } = { got: 'ждёт' }
    void get().then((page) => (visit.got = page))
    return visit
  }
  return { calls, draw, onFailure, guest }
}

test('одновременные первые запросы ждут одну отрисовку, а дальше страница готова', async () => {
  const { calls, draw, guest } = drawing()
  const first = [guest(), guest(), guest()]
  await settle()
  expect(first.map(({ got }) => got)).toEqual(['ждёт', 'ждёт', 'ждёт'])
  calls[0]!.resolve(HTML)
  await settle()
  expect(first.map(({ got }) => got)).toEqual([HTML, HTML, HTML])

  const later = guest()
  await pass(24 * 60 * 60_000)
  expect(later.got).toBe(HTML)
  expect(draw).toHaveBeenCalledTimes(1)
})

test('гости ждут одну на всех секунду, а отрисовка доделывается для следующих', async () => {
  const { calls, draw, onFailure, guest } = drawing()
  const first = guest()
  await pass(900)
  const second = guest()
  await pass(99)
  expect([first.got, second.got]).toEqual(['ждёт', 'ждёт'])
  await pass(1)
  expect([first.got, second.got]).toEqual([undefined, undefined])

  await pass(5_000)
  const late = guest()
  await settle()
  expect(late.got).toBeUndefined()
  calls[0]!.resolve(HTML)
  await settle()
  const next = guest()
  await settle()
  expect(next.got).toBe(HTML)
  expect(draw).toHaveBeenCalledTimes(1)
  expect(onFailure).not.toHaveBeenCalled()
})

test('сломанную страницу минуту не рисуют заново и сообщают о ней один раз', async () => {
  const { calls, draw, onFailure, guest } = drawing()
  const failure = new Error('нет document')
  guest()
  await settle()
  calls[0]!.reject(failure)
  await settle()

  const visits = [guest(), guest()]
  await settle()
  expect(visits.map(({ got }) => got)).toEqual([undefined, undefined])
  await pass(59_999)
  guest()
  await settle()
  expect(draw).toHaveBeenCalledTimes(1)
  expect(onFailure.mock.calls).toEqual([[failure]])

  await pass(1)
  const healed = guest()
  await settle()
  calls[1]!.resolve(HTML)
  await settle()
  expect(healed.got).toBe(HTML)
})

test('отрисовка, которая ждёт вечно, — сбой через десять секунд', async () => {
  const { draw, onFailure, guest } = drawing()
  guest()
  await pass(9_999)
  expect(onFailure).not.toHaveBeenCalled()
  await pass(1)
  expect(onFailure.mock.calls).toEqual([[new Error('страница не нарисовалась за 10 с')]])
  guest()
  await settle()
  expect(draw).toHaveBeenCalledTimes(1)
})
