/* WHAT a preset period button PUTS INTO THE FILTER: a token or days.
   A server that does not know tokens would silently skip the token and return everything. */

import { type DatePreset, presetDays } from './date-presets.ts'
import type { DateRangeValue } from './filters.ts'

/** `'token'`: the server computes the days on each request; `'days'`: the browser does. */
export type PresetAs = 'token' | 'days'

/** `zone`: whose days they are, by default the browser's. */
export function presetValue(preset: DatePreset, presetAs: PresetAs, zone?: string): DateRangeValue {
  if (presetAs === 'token') return { start: '', end: '', preset }
  const { from, to } = presetDays(preset, zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { start: from, end: to }
}
