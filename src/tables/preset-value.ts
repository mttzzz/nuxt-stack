/* ЧТО КЛАДЁТ В ФИЛЬТР кнопка готового периода: токен или дни. Сервер, который токенов не знает, молча пропустил бы токен и отдал всё. */

import { type DatePreset, presetDays } from './date-presets.ts'
import type { DateRangeValue } from './filters.ts'

/** `'token'` — дни считает сервер на каждом запросе; `'days'` — их считает браузер в своей часовой зоне. */
export type PresetAs = 'token' | 'days'

export function presetValue(preset: DatePreset, presetAs: PresetAs): DateRangeValue {
  if (presetAs === 'token') return { start: '', end: '', preset }
  const { from, to } = presetDays(preset, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { start: from, end: to }
}
