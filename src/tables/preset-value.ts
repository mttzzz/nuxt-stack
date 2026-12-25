/* WHAT a preset period button PUTS INTO THE FILTER: a token or days.
   A server that does not know tokens would silently skip the token and return everything. */

import { type DatePreset, presetDays } from './date-presets.ts'
import type { DateRangeValue } from './filters.ts'

/** `'token'`: the server computes the days on each request; `'days'`: the browser does, in its own time zone. */
export type PresetAs = 'token' | 'days'

export function presetValue(preset: DatePreset, presetAs: PresetAs): DateRangeValue {
  if (presetAs === 'token') return { start: '', end: '', preset }
  const { from, to } = presetDays(preset, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { start: from, end: to }
}
