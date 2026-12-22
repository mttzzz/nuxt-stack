import { describe, expect, test } from 'bun:test'

import { DATE_PRESET_VALUES, isDatePreset, presetBounds, presetDays } from '../../src/tables/date-presets.ts'

const at = (iso: string) => new Date(iso)
const days = (from: string, to: string) => ({ from, to })

describe('дни периода', () => {
  test.each([
    ['today', '2026-01-15', '2026-01-15'],
    ['yesterday', '2026-01-14', '2026-01-14'],
    ['last7d', '2026-01-09', '2026-01-15'],
    ['thisMonth', '2026-01-01', '2026-01-31'],
    ['prevMonth', '2025-12-01', '2025-12-31'],
    ['thisQuarter', '2026-01-01', '2026-03-31'],
    ['prevQuarter', '2025-10-01', '2025-12-31'],
    ['thisYear', '2026-01-01', '2026-12-31'],
    ['prevYear', '2025-01-01', '2025-12-31'],
  ] as const)('%s на 15 января', (preset, from, to) => {
    expect(presetDays(preset, 'UTC', at('2026-01-15T12:00:00Z'))).toEqual(days(from, to))
  })

  test('високосный февраль и месяц короче нынешнего', () => {
    const march = at('2028-03-01T12:00:00Z')
    expect(presetDays('yesterday', 'UTC', march)).toEqual(days('2028-02-29', '2028-02-29'))
    expect(presetDays('prevMonth', 'UTC', march)).toEqual(days('2028-02-01', '2028-02-29'))
    expect(presetDays('last7d', 'UTC', march)).toEqual(days('2028-02-24', '2028-03-01'))
    expect(presetDays('prevMonth', 'UTC', at('2026-03-31T12:00:00Z'))).toEqual(days('2026-02-01', '2026-02-28'))
  })

  test.each([
    ['2026-02-28', 'thisQuarter', '2026-01-01', '2026-03-31'],
    ['2026-04-01', 'thisQuarter', '2026-04-01', '2026-06-30'],
    ['2026-09-30', 'prevQuarter', '2026-04-01', '2026-06-30'],
    ['2026-12-31', 'thisQuarter', '2026-10-01', '2026-12-31'],
  ] as const)('%s: %s', (now, preset, from, to) => {
    expect(presetDays(preset, 'UTC', at(`${now}T12:00:00Z`))).toEqual(days(from, to))
  })

  test('«сегодня» — день зоны: к востоку год уже новый, к западу ещё старый', () => {
    expect(presetDays('today', 'Europe/Minsk', at('2026-12-31T22:30:00Z'))).toEqual(days('2027-01-01', '2027-01-01'))
    expect(presetDays('thisYear', 'Europe/Minsk', at('2026-12-31T22:30:00Z'))).toEqual(days('2027-01-01', '2027-12-31'))
    expect(presetDays('today', 'America/New_York', at('2027-01-01T03:00:00Z'))).toEqual(
      days('2026-12-31', '2026-12-31'),
    )
  })
})

const bounds = (preset: (typeof DATE_PRESET_VALUES)[number], zone: string, now: string) => {
  const { from, to } = presetBounds(preset, zone, at(now))
  return [from.toISOString(), to.toISOString()]
}

describe('границы периода', () => {
  test.each([
    ['обычный день', 'today', 'Europe/Minsk', '2026-08-17T10:00:00Z', '2026-08-16T21:00', '2026-08-17T21:00'],
    [
      'в день перевода вперёд 23 часа',
      'today',
      'Europe/Berlin',
      '2026-03-29T12:00:00Z',
      '2026-03-28T23:00',
      '2026-03-29T22:00',
    ],
    [
      'в день перевода назад 25 часов',
      'today',
      'Europe/Berlin',
      '2026-10-25T12:00:00Z',
      '2026-10-24T22:00',
      '2026-10-25T23:00',
    ],
    [
      'месяц с переводом часов',
      'thisMonth',
      'Europe/Berlin',
      '2026-03-15T12:00:00Z',
      '2026-02-28T23:00',
      '2026-03-31T22:00',
    ],
    ['полуночи не было', 'today', 'America/Santiago', '2026-09-06T12:00:00Z', '2026-09-06T04:00', '2026-09-07T03:00'],
    ['негодная зона — UTC', 'today', 'Not/AZone', '2026-08-17T10:00:00Z', '2026-08-17T00:00', '2026-08-18T00:00'],
    ['зоны нет — UTC', 'yesterday', '', '2026-08-17T00:00:00Z', '2026-08-16T00:00', '2026-08-17T00:00'],
  ] as const)('%s', (_name, preset, zone, now, from, to) => {
    expect(bounds(preset, zone, now)).toEqual([`${from}:00.000Z`, `${to}:00.000Z`])
  })

  test('сегодняшние периоды содержат «сейчас», прошлые кончаются до него — каждый час года в разных зонах', () => {
    const current: Partial<Record<(typeof DATE_PRESET_VALUES)[number], true>> = {
      today: true,
      last7d: true,
      thisMonth: true,
      thisQuarter: true,
      thisYear: true,
    }
    for (const zone of ['Europe/Berlin', 'America/Havana', 'Australia/Lord_Howe', 'Pacific/Chatham']) {
      for (
        let now = Date.parse('2026-01-01T00:00:00.500Z');
        now < Date.parse('2027-01-02T00:00:00Z');
        now += 7 * 3_600_000
      ) {
        for (const preset of DATE_PRESET_VALUES) {
          const { from, to } = presetBounds(preset, zone, new Date(now))
          const holds = current[preset] ? from.getTime() <= now && now < to.getTime() : to.getTime() <= now
          if (!holds)
            throw new Error(
              `${preset} ${zone} ${new Date(now).toISOString()}: ${from.toISOString()}…${to.toISOString()}`,
            )
        }
      }
    }
  })
})

test('чужой токен из адреса — не пресет', () => {
  expect(DATE_PRESET_VALUES.every(isDatePreset)).toBe(true)
  for (const value of ['tomorrow', 'TODAY', '', undefined, ['today']]) expect(isDatePreset(value)).toBe(false)
})
