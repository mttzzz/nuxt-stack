/* ФИЛЬТРЫ СПИСКА без вида: что за фильтр, как он лежит в адресе и чем подписан. Редактор рисует проект по `type`. */

import { type MaybeRefOrGetter, toValue } from 'vue'

import { parseDay } from '../lists/zone.ts'
import { DATE_PRESET_LABELS, type DatePreset, isDatePreset } from './date-presets.ts'

export interface SelectOption {
  label: string
  value: string | number
}

export interface DateRangeValue {
  /** `YYYY-MM-DD` или пусто. */
  start: string
  end: string
  /** Сильнее дат: в адрес и в запрос едет токен, дни считает сервер на каждом запросе. */
  preset?: DatePreset
}

export interface NumberRangeValue {
  min: string
  max: string
}

export type FilterValue = (string | number)[] | DateRangeValue | NumberRangeValue | string

interface FilterBase {
  /** Ключ значения и параметра адреса. */
  key: string
  label: string
  icon?: string
  category?: string
}

export interface SelectFilter extends FilterBase {
  type: 'select'
  options?: MaybeRefOrGetter<SelectOption[]>
  /** Варианты с ручки `defineSelectHandler`: поиск и подписи выбранного по `selectedIds`. */
  asyncOptions?: {
    endpoint: string
    queryParams?: Record<string, string>
    initialLimit?: number
    searchDebounce?: number
  }
  /** Ключ родительского фильтра: сменили его — этот снимается. */
  dependsOn?: string
  /** Варианты по значениям родителя. */
  resolveOptions?: (parentValues: string[]) => SelectOption[]
  defaultValue?: (string | number)[]
}

export interface DateRangeFilter extends FilterBase {
  type: 'date-range'
  /** По умолчанию `<key>From`, `<key>To`, `<key>Preset`. */
  dateFromKey?: string
  dateToKey?: string
  datePresetKey?: string
  defaultValue?: DateRangeValue
}

export interface NumberRangeFilter extends FilterBase {
  type: 'number-range'
  /** По умолчанию `<key>Min` и `<key>Max`. */
  numberMinKey?: string
  numberMaxKey?: string
  /** Подпись после числа: «руб.». */
  numberLabel?: string
  defaultValue?: NumberRangeValue
}

export interface ScalarFilter extends FilterBase {
  type: 'boolean' | 'text' | 'number'
  numberLabel?: string
  /** `boolean` — `'true'` или `'false'`. */
  defaultValue?: string
}

export type FilterDefinition = SelectFilter | DateRangeFilter | NumberRangeFilter | ScalarFilter

/** Параметры адреса, как их отдаёт роутер. */
export type AddressQuery = Record<string, string | null | (string | null)[] | undefined>

/** Что нужно от маршрута: `useRoute()` Nuxt подходит как есть. `vue-router` пакет в зависимостях не объявляет. */
export interface RouteLike {
  path: string
  name?: unknown
  query: AddressQuery
  hash?: string
}

/** Имя страницы: по шаблону маршрута, а не по пути, иначе каждый `/users/:id` — своя. */
export function pageOf({ name, path }: RouteLike): string {
  return typeof name === 'string' && name !== '' ? name : path
}

/** Все ключи адреса, которыми владеет фильтр. */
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

/** Чужое в адресе (`?tab=`, `?view=`): всё, кроме ключей фильтров и `reserved`. Переживает запись фильтров. */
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

/** Значение фильтра из адреса; `undefined` — в адресе его нет или там мусор. */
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

/** Значения всех фильтров, что есть в адресе. */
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

/** Параметры адреса и запроса одного значения; пустое значение — ничего. Списки — через запятую. */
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
  /* Значение бывает и из памяти браузера, где лежит что угодно: в параметры идут только непустые строки. */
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

/** Почему у выбранного нет имени: ещё едет, в списке такого нет или узнать не вышло. */
export type MissingName = 'pending' | 'absent' | 'unknown'

/* Значение без имени подписано словами: id из адреса человеку ничего не говорит, а бывает и тем, чего он видеть не должен. */
function selectLabel(
  definition: SelectFilter,
  selected: (string | number)[],
  names: Readonly<Record<string, string>>,
  missing: MissingName,
): string {
  const [first] = selected
  if (first === undefined) return 'Выбрать...'
  const options = definition.asyncOptions ? undefined : (toValue(definition.options) ?? [])
  const name = options ? options.find((option) => String(option.value) === String(first))?.label : names[String(first)]
  /* Пустой список вариантов проекта — он ещё не приехал или не приедет вовсе: «нет в списке» было бы неправдой. */
  const reason = options ? (options.length > 0 ? 'absent' : 'unknown') : missing
  if (name === undefined && reason === 'pending') return 'Загрузка...'
  if (name === undefined && reason === 'unknown') return `Выбрано: ${String(selected.length)}`
  const rest = selected.length > 1 ? ` +${String(selected.length - 1)}` : ''
  return `${name ?? 'Нет в списке'}${rest}`
}

const dayLabel = (text: string): string =>
  text.replace(/^(?<year>\d{4})-(?<month>\d\d)-(?<date>\d\d)$/u, '$<date>.$<month>.$<year>')
const NUMBER = new Intl.NumberFormat('ru', { maximumFractionDigits: 20 })
const numberLabel = (text: string): string => (text === '' ? '' : NUMBER.format(Number(text)))

function rangeLabel(from: string, to: string, unit: string): string {
  if (from && to) return `${from} — ${to}${unit}`
  if (from) return `от ${from}${unit}`
  return to ? `до ${to}${unit}` : 'Выбрать...'
}

/** Подпись значения на чипе. `names` — имена выбранных у фильтра с `asyncOptions`. */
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
  if (definition.type === 'boolean') return value === 'true' ? 'Да' : value === 'false' ? 'Нет' : 'Любое'
  if (!value) return 'Выбрать...'
  if (definition.type === 'text') return value.length > 24 ? `${value.slice(0, 24)}…` : value
  /* Число без единицы бывает номером: разряды его исказили бы. */
  return unit ? `${numberLabel(value)}${unit}` : value
}
