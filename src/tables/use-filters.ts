/* СОСТОЯНИЕ ФИЛЬТРОВ списка: значения, чипы с подписями и память в браузере. Адрес только читается — при создании и по
   `apply`; пишет его `useListAddress` или страница. Имена — как у мегафильтра, чтобы свои панели подключались без правок. */

import {
  computed,
  type ComputedRef,
  getCurrentScope,
  onScopeDispose,
  reactive,
  type Ref,
  ref,
  shallowReactive,
  watch,
} from 'vue'

import {
  type AddressQuery,
  type FilterDefinition,
  filterLabel,
  type FilterValue,
  type MissingName,
  pageOf,
  parseFilter,
  parseFilters,
  type RouteLike,
  type SelectFilter,
  type SelectOption,
  serializeFilter,
  serializeFilters,
} from './filters.ts'
import { fetchRead, type ReadRequest, withDeadline } from './read.ts'

export interface FilterToken {
  key: string
  label: string
  icon?: string
  type: FilterDefinition['type']
  value: FilterValue
  valueLabel: string
  /** У зависимого фильтра — с вариантами по значениям родителя. */
  definition: FilterDefinition
  isResolvingLabel: boolean
}

export interface Filters {
  definitions: readonly FilterDefinition[]
  activeFilters: Record<string, FilterValue>
  activeTokens: ComputedRef<FilterToken[]>
  availableFilters: ComputedRef<FilterDefinition[]>
  /** Параметры запроса и адреса: пустых значений нет. */
  apiFilters: ComputedRef<Record<string, string>>
  addFilter: (key: string, value?: FilterValue) => void
  updateFilter: (key: string, value: FilterValue) => void
  toggleFilterValue: (key: string, value: string | number) => void
  removeFilter: (key: string) => void
  /** Вернуть значения по умолчанию. */
  resetFilters: () => void
  /** Адрес сменился снаружи («Назад», ссылка, меню): состояние — как при открытии по нему. */
  apply: (query: AddressQuery) => void
  persistEnabled: Ref<boolean>
  togglePersist: (value: boolean) => void
  /** Подписи выбранных значений: ключ фильтра → значение → подпись. */
  labelCache: Record<string, Record<string, string>>
  updateLabelCache: (key: string, value: string | number, label: string) => void
}

export interface FiltersOptions {
  route: RouteLike
  /** Свой транспорт подписей выбранного. */
  request?: ReadRequest<SelectOption[]>
}

const isOptions = (body: unknown): body is SelectOption[] => Array.isArray(body)

/* Значение выбранного для множеств: `ключ фильтра\nзначение`. */
const nameKey = (key: string, value: unknown) => `${key}\n${String(value)}`

/* Копия: правка выбранного не должна менять `defaultValue` определения. */
function copy(value: FilterValue): FilterValue {
  if (Array.isArray(value)) return [...value]
  return typeof value === 'object' ? { ...value } : value
}

function emptyValue({ type }: FilterDefinition): FilterValue {
  if (type === 'select') return []
  if (type === 'date-range') return { start: '', end: '' }
  return type === 'number-range' ? { min: '', max: '' } : ''
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/* Приватный режим, переполнение, запрет встроенного браузера: память фильтров — удобство, а не данные. */
function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* ничего */
  }
}

export function useFilters(definitions: readonly FilterDefinition[], options: FiltersOptions): Filters {
  const transport = options.request ?? fetchRead<SelectOption[]>(isOptions)
  const page = pageOf(options.route)
  const flagKey = `mega-filter-persist:${page}`
  const stateKey = `mega-filter-state:${page}`
  const persistEnabled = ref(readStorage(flagKey) === '1')

  function defaults(): Record<string, FilterValue> {
    const values: Record<string, FilterValue> = {}
    for (const { key, defaultValue } of definitions) {
      if (defaultValue !== undefined) values[key] = copy(defaultValue)
    }
    return values
  }

  /* Сохранённое читается тем же разбором, что и адрес: чужая форма и мусор отсеиваются. */
  function stored(): Record<string, FilterValue> {
    const text = persistEnabled.value ? readStorage(stateKey) : null
    let saved: unknown
    try {
      saved = JSON.parse(text ?? 'null')
    } catch {
      return {}
    }
    if (typeof saved !== 'object' || saved === null) return {}
    const values: Record<string, FilterValue> = {}
    for (const definition of definitions) {
      const raw: unknown = Reflect.get(saved, definition.key)
      if (typeof raw !== 'string' && (typeof raw !== 'object' || raw === null)) continue
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- чужую форму отсеет разбор строкой ниже */
      const value = parseFilter(definition, serializeFilter(definition, raw as FilterValue))
      if (value !== undefined) values[definition.key] = value
    }
    return values
  }

  /* Что показать по адресу без фильтров и с ними: то же, что при открытии с нуля. */
  function opening(parsed: Record<string, FilterValue>): Record<string, FilterValue> {
    if (Object.keys(parsed).length > 0) return parsed
    const saved = stored()
    return Object.keys(saved).length > 0 ? saved : defaults()
  }

  const activeFilters = reactive<Record<string, FilterValue>>(opening(parseFilters(definitions, options.route.query)))

  let last: Record<string, string> = {}
  const apiFilters = computed(() => {
    const next = serializeFilters(definitions, activeFilters)
    /* Тот же объект, пока параметры те же: иначе пустой чип перечитывал бы список. */
    if (JSON.stringify(next) !== JSON.stringify(last)) last = next
    return last
  })

  function save(): void {
    if (!persistEnabled.value) return
    const kept = definitions.filter(
      (definition) => Object.keys(serializeFilter(definition, activeFilters[definition.key])).length > 0,
    )
    writeStorage(
      stateKey,
      kept.length === 0 ? null : JSON.stringify(Object.fromEntries(kept.map(({ key }) => [key, activeFilters[key]]))),
    )
  }

  const labelCache = reactive<Record<string, Record<string, string>>>({})
  const pending = shallowReactive(new Set<string>())
  const absent = shallowReactive(new Set<string>())
  const failed = new Set<string>()
  const flights = new Set<AbortController>()

  async function fetchLabels({ key, asyncOptions }: SelectFilter, ids: string[]): Promise<void> {
    const { endpoint, queryParams } = asyncOptions!
    const keys = ids.map((id) => nameKey(key, id))
    for (const id of keys) pending.add(id)
    const controller = new AbortController()
    flights.add(controller)
    try {
      const items = await withDeadline(controller, (signal) =>
        transport(endpoint, { query: { ...queryParams, selectedIds: ids.join(',') }, signal }),
      )
      labelCache[key] ??= {}
      const names = labelCache[key]
      for (const item of items) names[String(item.value)] = item.label
      for (const id of ids) {
        if (names[id] === undefined) absent.add(nameKey(key, id))
      }
    } catch {
      /* Чип подпишется числом выбранного; перечитаем, когда вернётся сеть. */
      for (const id of keys) failed.add(id)
    } finally {
      for (const id of keys) pending.delete(id)
      flights.delete(controller)
    }
  }

  function resolveLabels(): void {
    for (const definition of definitions) {
      if (definition.type !== 'select' || !definition.asyncOptions) continue
      const value = activeFilters[definition.key]
      if (!Array.isArray(value)) continue
      const ids = value.map(String).filter((id) => {
        const full = nameKey(definition.key, id)
        return (
          labelCache[definition.key]?.[id] === undefined && !pending.has(full) && !absent.has(full) && !failed.has(full)
        )
      })
      if (ids.length > 0) void fetchLabels(definition, ids)
    }
  }

  /* На сервере чипы не подписываются: запрос ушёл бы без cookie человека. */
  if (!import.meta.server) resolveLabels()

  watch(
    () => JSON.stringify(activeFilters),
    () => {
      save()
      resolveLabels()
    },
  )

  function retryLabels(): void {
    failed.clear()
    resolveLabels()
  }
  /* На сервере область компонента не закрывается: слушатель копился бы на каждый запрос. */
  if (!import.meta.server) globalThis.addEventListener?.('online', retryLabels)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      globalThis.removeEventListener?.('online', retryLabels)
      for (const flight of flights) flight.abort()
    })
  }

  function resetDependents(parent: string): void {
    for (const definition of definitions) {
      if (definition.type === 'select' && definition.dependsOn === parent && definition.key in activeFilters) {
        delete activeFilters[definition.key]
        resetDependents(definition.key)
      }
    }
  }

  function updateFilter(key: string, value: FilterValue): void {
    activeFilters[key] = copy(value)
    resetDependents(key)
  }

  function token(definition: FilterDefinition): FilterToken {
    const { key, label, icon, type } = definition
    const value = activeFilters[key]!
    let shownDefinition = definition
    if (definition.type === 'select' && definition.resolveOptions && definition.dependsOn) {
      const parent = activeFilters[definition.dependsOn]
      const variants = definition.resolveOptions(Array.isArray(parent) ? parent.map(String) : [])
      shownDefinition = { ...definition, options: variants }
    }
    const first = Array.isArray(value) ? nameKey(key, value[0]) : ''
    const missing: MissingName = pending.has(first) ? 'pending' : absent.has(first) ? 'absent' : 'unknown'
    return {
      key,
      label,
      icon,
      type,
      value,
      definition: shownDefinition,
      valueLabel: filterLabel(shownDefinition, value, labelCache[key], missing),
      isResolvingLabel: missing === 'pending',
    }
  }

  return {
    definitions,
    activeFilters,
    activeTokens: computed(() => definitions.filter(({ key }) => key in activeFilters).map(token)),
    availableFilters: computed(() => definitions.filter(({ key }) => !(key in activeFilters))),
    apiFilters,
    addFilter(key, value) {
      const definition = definitions.find((candidate) => candidate.key === key)
      if (definition) activeFilters[key] = value === undefined ? emptyValue(definition) : copy(value)
    },
    updateFilter,
    toggleFilterValue(key, value) {
      const selected = activeFilters[key]
      if (!Array.isArray(selected)) return
      const without = selected.filter((other) => String(other) !== String(value))
      updateFilter(key, without.length < selected.length ? without : [...selected, value])
    },
    removeFilter(key) {
      delete activeFilters[key]
      resetDependents(key)
    },
    resetFilters() {
      for (const key of Object.keys(activeFilters)) delete activeFilters[key]
      Object.assign(activeFilters, defaults())
      writeStorage(stateKey, null)
    },
    apply(query) {
      const parsed = parseFilters(definitions, query)
      /* Наша же запись в адрес возвращается сюда и ничего не меняет. */
      if (JSON.stringify(serializeFilters(definitions, parsed)) === JSON.stringify(apiFilters.value)) return
      const next = opening(parsed)
      for (const definition of definitions) {
        const { key } = definition
        const before = JSON.stringify(serializeFilter(definition, activeFilters[key]))
        const value = next[key]
        if (value === undefined) {
          /* Добавленный, но ещё пустой фильтр остаётся на панели. */
          if (before !== '{}') delete activeFilters[key]
        } else if (JSON.stringify(serializeFilter(definition, value)) !== before) {
          activeFilters[key] = value
        }
      }
    },
    persistEnabled,
    togglePersist(value) {
      persistEnabled.value = value
      writeStorage(flagKey, value ? '1' : null)
      if (value) save()
      else writeStorage(stateKey, null)
    },
    labelCache,
    updateLabelCache(key, value, label) {
      labelCache[key] ??= {}
      labelCache[key][String(value)] = label
    },
  }
}
