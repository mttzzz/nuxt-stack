import { expect, test } from 'bun:test'

import { daysOf, daysOfRow, isAmong, textOf, united } from '../../src/realtime/days.ts'

const day = (text: string): number => Date.parse(text) / 86_400_000

test('days are joined where they touch, and over the smallest gaps when they are too many for a message', () => {
  expect(
    united([
      [5, 6],
      [1, 2, 9, 9],
      [3, 3],
      [6, 7],
    ]),
  ).toEqual([1, 3, 5, 7, 9, 9])
  expect(united([])).toEqual([])
  /* Ten of them: 100 and 102, 200 and 203 are the nearest. */
  const many = united([10, 20, 30, 40, 50, 60, 100, 102, 200, 203].map((one) => [one, one]))
  expect(many).toEqual([10, 10, 20, 20, 30, 30, 40, 40, 50, 50, 60, 60, 100, 102, 200, 203])
})

test('the text of a trigger, before 1970 too; none of an older one', () => {
  expect(daysOfRow({ '@days': '{[-3,-1),[20788,20789)}' })).toEqual([-3, -2, 20_788, 20_788])
  expect(daysOfRow({ '@days': null })).toBeUndefined()
  expect(daysOfRow({ id: 1 })).toBeUndefined()
})

test('a page is concerned by a day it shows, its first and its last one too, and by one it has named wrongly', () => {
  const december = ['2026-12-01', '2026-12-31'] as const
  const isDecember = (...days: string[]) => isAmong(days.map(day), december)
  expect(isDecember('2026-12-01', '2026-12-01')).toBe(true)
  expect(isDecember('2026-12-31', '2026-12-31')).toBe(true)
  expect(isDecember('2026-11-30', '2026-11-30')).toBe(false)
  expect(isDecember('2027-01-01', '2027-01-01')).toBe(false)
  /* From before it until after it, and the second of two. */
  expect(isDecember('2026-11-01', '2027-02-01')).toBe(true)
  expect(isDecember('2026-11-01', '2026-11-02', '2026-12-05', '2026-12-05')).toBe(true)
  /* A pause between two is no day of either. */
  expect(isDecember('2026-11-01', '2026-11-02', '2027-01-05', '2027-01-05')).toBe(false)
  for (const wrong of [
    ['2026-12-31', '2026-12-01'],
    ['2026-12-1', '2026-12-31'],
    ['01.12.2026', ''],
  ] as const)
    expect(isAmong([day('2020-01-01'), day('2020-01-01')], wrong)).toBe(true)
  expect(textOf(day('2026-12-01'))).toBe('2026-12-01')
})

test('days of a change alone: a topic of the project may call so anything', () => {
  expect(daysOf({ days: [1, 2], at: '1:2' })).toEqual([1, 2])
  for (const other of [
    { days: [1, 2] },
    { days: ['2026-12-01'], at: '1' },
    { days: [1], at: '1' },
    { days: [], at: '1' },
    { at: '1' },
  ]) {
    expect(daysOf(other)).toBeUndefined()
  }
})
