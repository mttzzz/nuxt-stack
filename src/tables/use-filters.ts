/* FILTER STATE of a list: values, chips with labels, and memory in the browser. The address is only read, on creation and on
   `apply`; it is written by `useListAddress` or the page. Names match the megafilter's, so that custom panels plug in without changes. */

import {
  computed,
  type ComputedRef,
  getCurrentScope,
  onScopeDispose,
  reactive,
  type Ref,
  ref,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue'

import { watchDirectRead } from '../errors/direct-reads.ts'
import {
  type AddressQuery,
  type FilterDefinition,
  filterKeys,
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
  /** For a dependent filter: with options per parent values. */
  definition: FilterDefinition
  isResolvingLabel: boolean
  /** Why the selected value has no label. */
  missingName: MissingName
}

export interface Filters {
  definitions: readonly FilterDefinition[]
  activeFilters: Record<string, FilterValue>
  activeTokens: ComputedRef<FilterToken[]>
  availableFilters: ComputedRef<FilterDefinition[]>
  /** Request parameters: no empty values. */
  apiFilters: ComputedRef<Record<string, string>>
  /** Address parameters: `apiFilters`, or, when all are cleared and some filters have a default, empty keys (`status=`). */
  addressFilters: ComputedRef<Record<string, string>>
  addFilter: (key: string, value?: FilterValue) => void
  updateFilter: (key: string, value: FilterValue) => void
  toggleFilterValue: (key: string, value: string | number) => void
  removeFilter: (key: string) => void
  /** Restore the default values. */
  resetFilters: () => void
  /** The address changed from outside ("Back", a link, the menu): state becomes as if opened at that address. */
  apply: (query: AddressQuery) => void
  persistEnabled: Ref<boolean>
  togglePersist: (value: boolean) => void
  /** Labels of the selected values: filter key → value → label. */
  labelCache: Record<string, Record<string, string>>
  updateLabelCache: (key: string, value: string | number, label: string) => void
}

export interface FiltersOptions {
  route: RouteLike
  /** Under which name the filters are remembered; `route.name` by default. */
  memoryKey?: string
  /** Custom transport for the labels of selected values. */
  request?: ReadRequest<SelectOption[]>
}

const isOptions = (body: unknown): body is SelectOption[] => Array.isArray(body)

/* A selected value as used in sets: `filter key\nvalue`. */
const nameKey = (key: string, value: unknown) => `${key}\n${String(value)}`

/* A copy: editing the selection must not change the definition's `defaultValue`. */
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

/* Private mode, overflow, an in-app browser forbidding it: filter memory is a convenience, not data. */
function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* nothing */
  }
}

export function useFilters(definitions: readonly FilterDefinition[], options: FiltersOptions): Filters {
  const transport = options.request ?? fetchRead<SelectOption[]>(isOptions)
  const page = options.memoryKey ?? pageOf(options.route)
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

  /* Filters for which having no value is not the same as "not named". */
  const defaulted = definitions.filter(
    (definition) => Object.keys(serializeFilter(definition, definition.defaultValue)).length > 0,
  )

  /* Saved state is read by the same parser as the address: foreign shapes and junk are dropped. `undefined` means nothing is remembered. */
  function stored(): Record<string, FilterValue> | undefined {
    const text = persistEnabled.value ? readStorage(stateKey) : null
    let saved: unknown
    try {
      saved = JSON.parse(text ?? 'null')
    } catch {
      return undefined
    }
    if (typeof saved !== 'object' || saved === null) return undefined
    const values: Record<string, FilterValue> = {}
    let remembered = false
    for (const definition of definitions) {
      const raw: unknown = Reflect.get(saved, definition.key)
      /* `null` is a cleared default. */
      if (raw === null && defaulted.includes(definition)) remembered = true
      if (typeof raw !== 'string' && (typeof raw !== 'object' || raw === null)) continue
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the parsing on the line below drops a foreign shape */
      const value = parseFilter(definition, serializeFilter(definition, raw as FilterValue))
      if (value === undefined) continue
      values[definition.key] = value
      remembered = true
    }
    return remembered ? values : undefined
  }

  /* The address speaks about filters through values or through the empty key of a cleared default. */
  const speaks = (query: AddressQuery, parsed: Record<string, FilterValue>) =>
    Object.keys(parsed).length > 0 ||
    defaulted.some((definition) => filterKeys(definition).some((key) => query[key] === ''))

  function addressOf(values: Record<string, FilterValue>): Record<string, string> {
    const params = serializeFilters(definitions, values)
    if (Object.keys(params).length > 0) return params
    return Object.fromEntries(defaulted.map((definition) => [filterKeys(definition)[0]!, '']))
  }

  /* What to show for an address: the same as when opening from scratch. */
  function opening(query: AddressQuery): Record<string, FilterValue> {
    const parsed = parseFilters(definitions, query)
    return speaks(query, parsed) ? parsed : (stored() ?? defaults())
  }

  const activeFilters = reactive<Record<string, FilterValue>>(opening(options.route.query))

  let last: Record<string, string> = {}
  const apiFilters = computed(() => {
    const next = serializeFilters(definitions, activeFilters)
    /* The same object while the parameters are the same: otherwise an empty chip would re-read the list. */
    if (JSON.stringify(next) !== JSON.stringify(last)) last = next
    return last
  })
  const addressFilters = computed(() => addressOf(activeFilters))

  function save(): void {
    if (!persistEnabled.value) return
    const kept = definitions.flatMap((definition): [string, FilterValue | null][] => {
      const value = activeFilters[definition.key]
      if (value !== undefined && Object.keys(serializeFilter(definition, value)).length > 0) {
        return [[definition.key, value]]
      }
      return defaulted.includes(definition) ? [[definition.key, null]] : []
    })
    writeStorage(stateKey, kept.length === 0 ? null : JSON.stringify(Object.fromEntries(kept)))
  }

  const labelCache = reactive<Record<string, Record<string, string>>>({})
  const pending = shallowReactive(new Set<string>())
  const absent = shallowReactive(new Set<string>())
  const failed = shallowReactive(new Set<string>())
  const labelFailure = shallowRef<unknown>()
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
    } catch (error) {
      /* The chip will be labelled with the number selected; re-read when the network returns or the failure strip asks. */
      labelFailure.value = error
      for (const id of keys) failed.add(id)
    } finally {
      for (const id of keys) pending.delete(id)
      flights.delete(controller)
    }
  }

  const unnamed = (key: string, value: FilterValue | undefined): string[] =>
    Array.isArray(value) ? value.map(String).filter((id) => labelCache[key]?.[id] === undefined) : []

  async function resolveLabels(): Promise<void> {
    const reads = definitions.flatMap((definition) => {
      if (definition.type !== 'select' || !definition.asyncOptions) return []
      const ids = unnamed(definition.key, activeFilters[definition.key]).filter((id) => {
        const full = nameKey(definition.key, id)
        return !pending.has(full) && !absent.has(full) && !failed.has(full)
      })
      return ids.length > 0 ? [fetchLabels(definition, ids)] : []
    })
    await Promise.all(reads)
  }

  /* Chips are not labelled on the server: the request would go without the person's cookie. */
  if (!import.meta.server) void resolveLabels()

  /* Only the person's own choice is remembered: `apply` sets the selection from the address
     under this flag. The watcher is synchronous, so it runs while the flag is still set. */
  let applying = false
  watch(
    () => JSON.stringify(activeFilters),
    () => {
      if (!applying) save()
    },
    { flush: 'sync' },
  )
  watch(apiFilters, () => void resolveLabels())

  async function retryLabels(): Promise<void> {
    failed.clear()
    await resolveLabels()
  }
  const isUnread = ([key, value]: [string, FilterValue]): boolean =>
    unnamed(key, value).some((id) => failed.has(nameKey(key, id)))
  watchDirectRead({
    error: () => (Object.entries(activeFilters).some(isUnread) ? labelFailure.value : undefined),
    hasData: () => false,
    retry: retryLabels,
  })
  /* On the server the component scope is not closed: a listener would pile up with every request. */
  const onOnline = (): void => void retryLabels()
  if (!import.meta.server) globalThis.addEventListener?.('online', onOnline)
  if (getCurrentScope()) {
    onScopeDispose(() => {
      globalThis.removeEventListener?.('online', onOnline)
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
    const [first] = unnamed(key, value)
    const full = nameKey(key, first)
    const missing: MissingName = pending.has(full) ? 'pending' : absent.has(full) ? 'absent' : 'unknown'
    return {
      key,
      label,
      icon,
      type,
      value,
      definition: shownDefinition,
      valueLabel: filterLabel(shownDefinition, value, labelCache[key], missing),
      isResolvingLabel: missing === 'pending',
      missingName: missing,
    }
  }

  return {
    definitions,
    activeFilters,
    activeTokens: computed(() => definitions.filter(({ key }) => key in activeFilters).map(token)),
    availableFilters: computed(() => definitions.filter(({ key }) => !(key in activeFilters))),
    apiFilters,
    addressFilters,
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
      const named = speaks(query, parsed) ? addressOf(parsed) : {}
      /* Our own write to the address comes back here and changes nothing. */
      if (JSON.stringify(named) === JSON.stringify(addressFilters.value)) return
      const next = opening(query)
      applying = true
      for (const definition of definitions) {
        const { key } = definition
        const before = JSON.stringify(serializeFilter(definition, activeFilters[key]))
        const value = next[key]
        if (value === undefined) {
          /* A filter that has been added but is still empty stays on the panel. */
          if (before !== '{}') delete activeFilters[key]
        } else if (JSON.stringify(serializeFilter(definition, value)) !== before) {
          activeFilters[key] = value
        }
      }
      applying = false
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
