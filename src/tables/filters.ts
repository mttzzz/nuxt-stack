/* LIST FILTERS without the view: what a filter is, how it is stored in the URL
   and how it is labelled. The project renders the editor by `type`. */

import { type MaybeRefOrGetter, toValue } from 'vue'

import { parseDay } from '../lists/zone.ts'
import { HAS_LANGUAGES } from '../words/index.ts'
import { say } from '../words/tables/index.ts'
import { DATE_PRESET_LABELS, type DatePreset, isDatePreset } from './date-presets.ts'

export interface SelectOption {
  label: string
  value: string | number
}

export interface DateRangeValue {
  /** `YYYY-MM-DD` or empty. */
  start: string
  end: string
  /** Overrides the dates: the token goes into the URL and the request, the server computes the days on every request. */
  preset?: DatePreset
}

export interface NumberRangeValue {
  min: string
  max: string
}

export type FilterValue = (string | number)[] | DateRangeValue | NumberRangeValue | string

interface FilterBase {
  /** Key of the value and of the URL parameter. */
  key: string
  label: string
  icon?: string
  category?: string
}

export interface SelectFilter extends FilterBase {
  type: 'select'
  options?: MaybeRefOrGetter<SelectOption[]>
  /** Options from a `defineSelectHandler` endpoint: search, and labels of the selected ones by `selectedIds`. */
  asyncOptions?: {
    endpoint: string
    queryParams?: Record<string, string>
    initialLimit?: number
    searchDebounce?: number
  }
  /** Key of the parent filter: when it changes, this one is cleared. */
  dependsOn?: string
  /** Options based on the parent's values. */
  resolveOptions?: (parentValues: string[]) => SelectOption[]
  defaultValue?: (string | number)[]
}

export interface DateRangeFilter extends FilterBase {
  type: 'date-range'
  /** Defaults to `<key>From`, `<key>To`, `<key>Preset`. */
  dateFromKey?: string
  dateToKey?: string
  datePresetKey?: string
  defaultValue?: DateRangeValue
}

export interface NumberRangeFilter extends FilterBase {
  type: 'number-range'
  /** Defaults to `<key>Min` and `<key>Max`. */
  numberMinKey?: string
  numberMaxKey?: string
  /** Label after the number: «руб.». */
  numberLabel?: string
  defaultValue?: NumberRangeValue
}

export interface ScalarFilter extends FilterBase {
  type: 'boolean' | 'text' | 'number'
  numberLabel?: string
  /** `boolean` — `'true'` or `'false'`. */
  defaultValue?: string
}

export type FilterDefinition = SelectFilter | DateRangeFilter | NumberRangeFilter | ScalarFilter

/** URL parameters as the router returns them. */
export type AddressQuery = Record<string, string | null | (string | null)[] | undefined>

/** What is needed from the route: Nuxt's `useRoute()` fits as is. The package does not declare `vue-router` in its dependencies. */
export interface RouteLike {
  path: string
  name?: unknown
  query: AddressQuery
  hash?: string
}

/** Page name: from the route pattern, not the path, otherwise every `/users/:id` is a page of its own. */
export function pageOf({ name, path }: RouteLike): string {
  return typeof name === 'string' && name !== '' ? name : path
}

/** All URL keys owned by the filter. */
export function filterKeys(definition: FilterDefinition): string[] {
  const { key } = definition
  if (definition.type === 'date-range') {
    const { dateFromKey = `${key}From`, dateToKey = `${key}To`, datePresetKey = `${key}Preset` } = definition
    return [dateFromKey, dateToKey, datePresetKey]
  }
  if (definition.type === 'number-range') {
    const { numberMinKey = `${key}Min`, numberMaxKey = `${key}Max` } = definition
    return [numberMinKey, numberMaxKey]
  }
  return [key]
}

/** Foreign parts of the URL (`?tab=`, `?view=`): everything except filter keys and `reserved`. Survives filter writes. */
export function foreignQuery(
  query: AddressQuery,
  definitions: readonly FilterDefinition[],
  reserved: readonly string[] = [],
): AddressQuery {
  const owned = new Set([...reserved, ...definitions.flatMap(filterKeys)])
  return Object.fromEntries(Object.entries(query).filter(([key]) => !owned.has(key)))
}

export function firstValue(raw: AddressQuery[string]): string | undefined {
  return (Array.isArray(raw) ? raw[0] : raw) ?? undefined
}

const day = (text: string | undefined) => (text !== undefined && parseDay(text) !== undefined ? text : '')
const number = (text: string | undefined) => (text && Number.isFinite(Number(text)) ? text : '')

/** Filter value from the URL; `undefined` means it is not in the URL or is garbage there. */
export function parseFilter(definition: FilterDefinition, query: AddressQuery): FilterValue | undefined {
  const [first = '', second, third] = filterKeys(definition).map((key) => firstValue(query[key]))
  switch (definition.type) {
    case 'select': {
      const raw = query[definition.key]
      const values = (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).split(',').filter(Boolean)
      return values.length > 0 ? values : undefined
    }
    case 'date-range': {
      if (isDatePreset(third)) return { start: '', end: '', preset: third }
      const range = { start: day(first), end: day(second) }
      return range.start || range.end ? range : undefined
    }
    case 'number-range': {
      const range = { min: number(first), max: number(second) }
      return range.min || range.max ? range : undefined
    }
    case 'boolean': {
      return first === 'true' || first === 'false' ? first : undefined
    }
    case 'number': {
      return number(first) || undefined
    }
    default: {
      return first || undefined
    }
  }
}

/** Values of all the filters present in the URL. */
export function parseFilters(
  definitions: readonly FilterDefinition[],
  query: AddressQuery,
): Record<string, FilterValue> {
  const values: Record<string, FilterValue> = {}
  for (const definition of definitions) {
    const value = parseFilter(definition, query)
    if (value !== undefined) values[definition.key] = value
  }
  return values
}

/** URL and request parameters of one value; an empty value gives nothing. Lists are comma-separated. */
export function serializeFilter(definition: FilterDefinition, value: FilterValue | undefined): Record<string, string> {
  if (value === undefined) return {}
  const keys = filterKeys(definition)
  const pairs: [string, string | undefined][] = []
  if (Array.isArray(value)) {
    pairs.push([definition.key, value.join(',')])
  } else if (typeof value === 'string') {
    pairs.push([definition.key, value])
  } else if ('start' in value) {
    if (value.preset) pairs.push([keys[2]!, value.preset])
    else pairs.push([keys[0]!, value.start], [keys[1]!, value.end])
  } else {
    pairs.push([keys[0]!, value.min], [keys[1]!, value.max])
  }
  /* A value may also come from browser storage, which can hold anything: only non-empty strings go into the parameters. */
  return Object.fromEntries(
    pairs.filter((pair): pair is [string, string] => typeof pair[1] === 'string' && pair[1] !== ''),
  )
}

export function serializeFilters(
  definitions: readonly FilterDefinition[],
  values: Readonly<Record<string, FilterValue>>,
): Record<string, string> {
  return Object.assign({}, ...definitions.map((definition) => serializeFilter(definition, values[definition.key])))
}

/** Why the selected value has no name: still on its way, not in the list, or the lookup failed. */
export type MissingName = 'pending' | 'absent' | 'unknown'

/* A value without a name is labeled with words: an id from the address tells a person nothing, and may even be one they must not see. */
function selectLabel(
  definition: SelectFilter,
  selected: (string | number)[],
  names: Readonly<Record<string, string>>,
  missing: MissingName,
): string {
  const [first] = selected
  if (first === undefined) return say.choose
  const options = definition.asyncOptions ? undefined : (toValue(definition.options) ?? [])
  const name = options ? options.find((option) => String(option.value) === String(first))?.label : names[String(first)]
  /* An empty list of options from the project means it has not arrived yet or never will: «нет в списке» would be untrue. */
  const reason = options ? (options.length > 0 ? 'absent' : 'unknown') : missing
  if (name === undefined && reason === 'pending') return say.loadingName
  if (name === undefined && reason === 'unknown') return say.chosen(selected.length)
  const rest = selected.length > 1 ? ` +${String(selected.length - 1)}` : ''
  return `${name ?? say.absent}${rest}`
}

const dayLabel = (text: string): string =>
  HAS_LANGUAGES && parseDay(text) !== undefined
    ? new Date(text).toLocaleDateString(say.language, { timeZone: 'UTC' })
    : text.replace(/^(?<year>\d{4})-(?<month>\d\d)-(?<date>\d\d)$/u, '$<date>.$<month>.$<year>')
const numberLabel = (text: string): string =>
  text === '' ? '' : Number(text).toLocaleString(say.language, { maximumFractionDigits: 20 })

function rangeLabel(from: string, to: string, unit: string): string {
  if (from && to) return `${from} — ${to}${unit}`
  if (from) return say.since(`${from}${unit}`)
  return to ? say.upTo(`${to}${unit}`) : say.choose
}

/** Label of the value on the chip. `names` are the names of the selected values of a filter with `asyncOptions`. */
export function filterLabel(
  definition: FilterDefinition,
  value: FilterValue,
  names: Readonly<Record<string, string>> = {},
  missing: MissingName = 'unknown',
): string {
  if (Array.isArray(value)) {
    return definition.type === 'select' ? selectLabel(definition, value, names, missing) : value.join(', ')
  }
  const unit =
    (definition.type === 'number' || definition.type === 'number-range') && definition.numberLabel
      ? ` ${definition.numberLabel}`
      : ''
  if (typeof value !== 'string') {
    if (!('start' in value)) return rangeLabel(numberLabel(value.min), numberLabel(value.max), unit)
    return value.preset ? DATE_PRESET_LABELS[value.preset] : rangeLabel(dayLabel(value.start), dayLabel(value.end), '')
  }
  if (definition.type === 'boolean') return value === 'true' ? say.yes : value === 'false' ? say.no : say.any
  if (!value) return say.choose
  /* A number without a unit may be an identifying number: digit grouping would distort it. */
  return unit ? `${numberLabel(value)}${unit}` : value
}
