/* ПОИСК В СЕЛЕКТЕ ФОРМЫ по ручке `defineSelectHandler`: выдача с паузой набора, выбранное и его синхронизация с моделью формы.
   Без vue-query. */

import {
  computed,
  type ComputedRef,
  getCurrentInstance,
  getCurrentScope,
  type MaybeRefOrGetter,
  onMounted,
  onScopeDispose,
  type Ref,
  ref,
  shallowRef,
  toValue,
  watch,
} from 'vue'

import { describeFailure, type Failure } from '../errors/index.ts'
import type { SelectOption } from './filters.ts'
import { fetchRead, type ReadRequest, withDeadline } from './read.ts'

export interface SelectMenuItem<V extends string | number = string | number> {
  label: string
  value: V
}

export interface SelectSearchOptions<V extends string | number> {
  endpoint: string
  /** Реактивные: сменились — выдача перечитывается (зависимые селекты). */
  queryParams?: MaybeRefOrGetter<Record<string, unknown>>
  initialLimit?: number
  /** Пауза набора перед запросом, мс; очистка строки — без паузы. */
  searchDebounce?: number
  multiple?: boolean
  /** Значения в форме: заполняются выбором. */
  modelValue?: Ref<V | V[] | undefined>
  /** Открытие окна: каждый раз выбор сбрасывается и выдача читается заново. */
  openRef?: Ref<boolean>
  /** Читать при монтировании и выбрать то, что уже в `modelValue`. */
  immediate?: boolean
  request?: ReadRequest<SelectOption[]>
}

interface SelectSearch<V extends string | number> {
  items: ComputedRef<SelectMenuItem<V>[]>
  searchTerm: Ref<string>
  /** Первая выдача едет. */
  isLoading: ComputedRef<boolean>
  isSearching: ComputedRef<boolean>
  /** Первая выдача уже ответила. */
  isInitialized: Ref<boolean>
  failure: Ref<Failure | undefined>
  /** Ждёт ответа выдачи, а не обещания запроса: кончается и без сети, и при размонтировании. */
  loadInitial: () => Promise<void>
  reset: () => void
}

export interface SingleSelectSearch<V extends string | number> extends SelectSearch<V> {
  selected: Ref<SelectMenuItem<V> | undefined>
  value: () => V | undefined
  setSelected: (item: SelectMenuItem<V> | undefined) => void
  /** Значения вне выдачи дочитываются по `selectedIds`. */
  setSelectedByValue: (value: V | null | undefined) => Promise<void>
}

export interface MultipleSelectSearch<V extends string | number> extends SelectSearch<V> {
  selected: Ref<SelectMenuItem<V>[]>
  value: () => V[]
  setSelected: (items: SelectMenuItem<V>[]) => void
  setSelectedByValue: (values: V[] | null | undefined) => Promise<void>
}

type Value = string | number
type Selected = SelectMenuItem | SelectMenuItem[] | undefined

/* Шире обеих перегрузок. Методы, а не свойства-функции: их параметры TS сверяет в обе стороны, и перегрузки совместимы с
   реализацией без приведений. */
interface AnySelectSearch extends SelectSearch<Value> {
  selected: Ref<Selected>
  value(): Value | Value[] | undefined
  setSelected(item: Selected): void
  setSelectedByValue(value: Value | Value[] | null | undefined): Promise<void>
}

const isOptions = (body: unknown): body is SelectOption[] => Array.isArray(body)

export function useSelectSearch<V extends Value = Value>(
  options: SelectSearchOptions<V> & { multiple: true },
): MultipleSelectSearch<V>
export function useSelectSearch<V extends Value = Value>(
  options: SelectSearchOptions<V> & { multiple?: false },
): SingleSelectSearch<V>
export function useSelectSearch(options: SelectSearchOptions<Value>): AnySelectSearch {
  const { endpoint, queryParams, initialLimit = 100, searchDebounce = 300, multiple = false, modelValue } = options
  const transport = options.request ?? fetchRead<SelectOption[]>(isOptions)

  const searchTerm = ref('')
  const search = ref('')
  const found = shallowRef<SelectMenuItem[]>([])
  const selected = ref<Selected>(multiple ? [] : undefined)
  const started = ref(false)
  const loading = ref(false)
  const isInitialized = ref(false)
  const failure = shallowRef<Failure>()

  /* Выдача по параметрам: стёртый поиск показывает прежний список сразу, а перечитывает следом. */
  const seen = new Map<string, SelectMenuItem[]>()
  /* Параметры последней отправки: `reset()` и `loadInitial()` подряд не должны читать дважды. */
  let requested = ''
  let flight: AbortController | undefined
  const waiting: (() => void)[] = []
  const settle = () => {
    for (const resolve of waiting.splice(0)) resolve()
  }

  const query = (): Record<string, unknown> => ({
    ...toValue(queryParams),
    limit: initialLimit,
    ...(search.value !== '' && { search: search.value }),
  })

  const read = (params: Record<string, unknown>, controller: AbortController): Promise<SelectOption[]> =>
    withDeadline(controller, (signal) => transport(endpoint, { query: params, signal }))

  async function load(): Promise<void> {
    flight?.abort()
    const controller = new AbortController()
    flight = controller
    const params = query()
    const key = JSON.stringify(params)
    requested = key
    const known = seen.get(key)
    if (known) found.value = known
    loading.value = true
    try {
      const items = await read(params, controller)
      if (flight !== controller) return
      seen.set(key, items)
      found.value = items
      failure.value = undefined
    } catch (error) {
      /* Отменённый поиск список не трогает: выдачу принесёт следующий. */
      if (flight !== controller) return
      failure.value = describeFailure(error)
    }
    loading.value = false
    isInitialized.value = true
    settle()
  }

  function loadInitial(): Promise<void> {
    if (!started.value) {
      started.value = true
      void load()
    }
    if (!loading.value || seen.has(JSON.stringify(query()))) return Promise.resolve()
    return new Promise((resolve) => waiting.push(resolve))
  }

  function abort(): void {
    flight?.abort()
    flight = undefined
    loading.value = false
    settle()
  }

  /* Растёт с каждым программным выбором и сбросом: поздний ответ `selectedIds` прежнего в форму не пишет. */
  let choice = 0

  function reset(): void {
    choice += 1
    selected.value = multiple ? [] : undefined
    searchTerm.value = ''
    search.value = ''
    started.value = false
    isInitialized.value = false
    failure.value = undefined
    found.value = []
    seen.clear()
    abort()
  }

  let pause: ReturnType<typeof setTimeout> | undefined
  watch(searchTerm, (text) => {
    clearTimeout(pause)
    if (text === '') search.value = ''
    else {
      pause = setTimeout(() => {
        search.value = text
      }, searchDebounce)
    }
  })
  watch(
    () => JSON.stringify(query()),
    (key) => {
      if (started.value && key !== requested) void load()
    },
  )
  if (getCurrentScope()) {
    onScopeDispose(() => {
      clearTimeout(pause)
      abort()
    })
  }

  const chosen = (): SelectMenuItem[] => {
    const value = selected.value
    if (Array.isArray(value)) return value
    return value ? [value] : []
  }
  const items = computed(() => {
    if (searchTerm.value !== '') return found.value
    const listed = new Set(found.value.map((item) => item.value))
    return [...chosen().filter((item) => !listed.has(item.value)), ...found.value]
  })

  if (modelValue) {
    watch(
      selected,
      (value) => {
        if (multiple) modelValue.value = Array.isArray(value) ? value.map((item) => item.value) : []
        else modelValue.value = Array.isArray(value) ? undefined : value?.value
      },
      { deep: true, flush: 'sync' },
    )
  }

  async function setSelectedByValue(value: Value | Value[] | null | undefined): Promise<void> {
    const mine = ++choice
    const before = selected.value
    const wanted = value === null || value === undefined ? [] : [value].flat()
    if (wanted.length === 0) {
      selected.value = multiple ? [] : undefined
      return
    }
    const listed = new Map(found.value.map((item) => [String(item.value), item]))
    const missing = wanted.filter((id) => !listed.has(String(id)))
    /* Вариант не в первой выдаче (старая запись, дальше лимита) всё равно выбран: иначе форма молча потеряла бы значение. */
    let placeholder = 'Нет в списке'
    if (missing.length > 0) {
      const params = { ...toValue(queryParams), selectedIds: missing.join(',') }
      try {
        for (const item of await read(params, new AbortController())) listed.set(String(item.value), item)
      } catch {
        placeholder = 'Не загружено'
      }
      /* Пока ответ ехал, окно переоткрыли или человек выбрал другое. */
      if (mine !== choice || selected.value !== before) return
    }
    const picked = wanted.map((id) => listed.get(String(id)) ?? { value: id, label: placeholder })
    selected.value = multiple ? picked : picked[0]
  }

  if (options.openRef) {
    watch(options.openRef, (open) => {
      if (!open) return
      reset()
      void loadInitial()
    })
  }
  if (options.immediate) {
    const start = async () => {
      await loadInitial()
      const current = modelValue?.value
      if (current !== undefined) await setSelectedByValue(current)
    }
    if (getCurrentInstance()) onMounted(start)
    else void start()
  }

  return {
    items,
    searchTerm,
    selected,
    isLoading: computed(() => loading.value && !isInitialized.value),
    isSearching: computed(() => loading.value && isInitialized.value),
    isInitialized,
    failure,
    value: () => (multiple ? chosen().map((item) => item.value) : chosen()[0]?.value),
    setSelected: (item: Selected) => {
      if (multiple) selected.value = Array.isArray(item) ? item : item ? [item] : []
      else selected.value = Array.isArray(item) ? item[0] : item
    },
    setSelectedByValue,
    loadInitial,
    reset,
  }
}
