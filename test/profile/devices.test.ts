import { describe, expect, test } from 'bun:test'

import { type DeviceSession, devicesRow } from '../../src/profile/devices.ts'
import type { ListItem } from '../../src/profile/types.ts'

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)'
const chrome = (version = 140) => `${WINDOWS} Chrome/${version}.0.0.0 Safari/537.36`
const EDGE = `${WINDOWS} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const IPAD =
  'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'

/* Local time: the words are those of the person's clock. */
const NOW = new Date(2026, 11, 27, 15, 0)
const at = (day: number, hour = 9, minute = 14, year = 2026, month = 11) => new Date(year, month, day, hour, minute)

const session = (
  id: string,
  userAgent: string | null,
  used: Date,
  extra: Partial<DeviceSession> = {},
): DeviceSession => ({
  id,
  userAgent,
  createdAt: at(1),
  updatedAt: used,
  current: false,
  ...extra,
})

const ended: string[] = []
const row = (sessions: DeviceSession[], end: (id: string) => Promise<unknown> = async (id) => ended.push(id)) =>
  devicesRow({ sessions, end, endOthers: async () => void ended.push('others'), now: NOW })
const lines = (items: readonly ListItem[]) => items.map(({ label, detail }) => [label, detail])

describe('the devices row', () => {
  test('the one the person is at stands first, cannot be ended and swallows no other', () => {
    const { items } = row([session('other', EDGE, at(27, 14)), session('mine', EDGE, at(20), { current: true })])
    expect(lines(items)).toEqual([
      ['Edge на Windows', 'Сейчас'],
      ['Edge на Windows', 'Сегодня в 14:14'],
    ])
    expect(items[0]).toMatchObject({ id: 'mine', isThis: true, badge: 'это устройство' })
    expect(items[0]!.end).toBeUndefined()
    expect(items[1]!.isThis).toBeUndefined()
  })

  test('words for when a device was used last: today with the time, yesterday, a date, a date of another year', () => {
    const { items } = row([
      session('a', IPHONE, at(27)),
      session('b', EDGE, at(26, 23, 59)),
      session('c', chrome(), at(3)),
      session('d', IPAD, at(3, 9, 14, 2025)),
      session('e', null, at(27, 8), { updatedAt: null, createdAt: at(27, 8, 5) }),
    ])
    expect(lines(items)).toEqual([
      ['Safari на iPhone', 'Сегодня в 09:14'],
      ['Неизвестное устройство', 'Сегодня в 08:05'],
      ['Edge на Windows', 'Вчера'],
      ['Chrome на Windows', '3 декабря'],
      ['Safari на iPad', '3 декабря 2025 г.'],
    ])
  })

  test('equal devices are one line, whatever their versions; another system or kind is another line', () => {
    const many = Array.from({ length: 20 }, (_, n) => session(`w${n}`, chrome(120 + n), at(3, 9, n)))
    const { items } = row([...many, session('p', IPHONE, at(2)), session('i', IPAD, at(2))])
    expect(items.map(({ label }) => label)).toEqual([
      'Chrome на Windows · 20 входов',
      'Safari на iPhone',
      'Safari на iPad',
    ])
    /* The line is as fresh as the freshest of them. */
    expect(items[0]!.detail).toBe('3 декабря')
    expect(row(many.slice(0, 2)).items[0]!.label).toBe('Chrome на Windows · 2 входа')
    expect(row(many.concat(session('x', chrome(), at(1))).slice(0, 21)).items[0]!.label).toBe(
      'Chrome на Windows · 21 вход',
    )
  })

  test('ending a line ends every sign-in in it, one after another', async () => {
    const started: string[] = []
    const finish: (() => void)[] = []
    let onSecond = () => {}
    const second = new Promise<void>((resolve) => (onSecond = resolve))
    const { items } = row([session('a', chrome(), at(3)), session('b', chrome(), at(2))], (id) => {
      if (started.push(id) === 2) onSecond()
      return new Promise<void>((resolve) => finish.push(resolve))
    })
    const done = items[0]!.end!()
    expect(started).toEqual(['a'])
    finish[0]!()
    await second
    finish[1]!()
    await done
    expect(started).toEqual(['a', 'b'])
  })

  test('a failed end stops there and is said to the caller', async () => {
    const tried: string[] = []
    const { items } = row([session('a', chrome(), at(3)), session('b', chrome(), at(2))], async (id) => {
      tried.push(id)
      throw new Error('нет')
    })
    await expect(items[0]!.end!()).rejects.toThrow('нет')
    expect(tried).toEqual(['a'])
  })

  test('the line keeps its id while its sessions go, so that its button stays itself', () => {
    const both = row([session('a', chrome(), at(3)), session('b', chrome(), at(2))])
    const one = row([session('b', chrome(), at(2))])
    expect(one.items[0]!.id).toBe(both.items[0]!.id)
  })

  test('a visitor’s sign-in never shares a line with the person’s own', () => {
    const { items } = row([
      session('own', chrome(), at(3)),
      session('visit', chrome(), at(2), { impersonatedBy: 'admin' }),
      session('visit2', chrome(), at(1), { impersonatedBy: 'admin' }),
    ])
    expect(lines(items)).toEqual([
      ['Chrome на Windows', '3 декабря'],
      ['Chrome на Windows · 2 входа', 'Вход администратора · 2 декабря'],
    ])
    expect(items[0]!.id).not.toBe(items[1]!.id)
  })

  test('ends all the others by the project’s own call, after a question', async () => {
    ended.length = 0
    const { others, end, nouns } = row([session('a', chrome(), at(3))])
    await others!.end()
    expect(ended).toEqual(['others'])
    expect(others!.question?.yes).toBe('Выйти')
    expect(end).toBe('Выйти')
    expect(nouns).toEqual(['устройство', 'устройства', 'устройств'])
  })
})
