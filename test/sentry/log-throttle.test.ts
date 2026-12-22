import { afterEach, expect, it, setSystemTime } from 'bun:test'

import { createLogThrottle } from '../../src/sentry/runtime/logger.ts'

afterEach(() => setSystemTime())

it('одинаковый текст — раз в окно, следующая запись несёт число проглоченных; другой текст не ждёт', () => {
  const throttle = createLogThrottle(1_000)
  const at = (ms: number, key: string): number | undefined => {
    setSystemTime(new Date(ms))
    return throttle(key)
  }

  expect([at(5_000, 'a'), at(5_500, 'a'), at(5_999, 'a'), at(5_999, 'b')]).toEqual([0, undefined, undefined, 0])
  expect([at(6_000, 'a'), at(6_500, 'a'), at(7_000, 'a')]).toEqual([2, undefined, 1])
})

it('ограничитель помнит сотню последних текстов: переменные сообщения не раздувают память', () => {
  const throttle = createLogThrottle(1_000)

  for (let index = 0; index <= 100; index += 1) throttle(`текст ${String(index)}`)

  expect(throttle('текст 100')).toBeUndefined()
  expect(throttle('текст 1')).toBeUndefined()
  expect(throttle('текст 0')).toBe(0)
})
