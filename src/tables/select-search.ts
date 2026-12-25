/* ПОИСК В СЕЛЕКТЕ ФОРМЫ по ручке `defineSelectHandler`: выдача с паузой набора, выбранное и его синхронизация с моделью формы.
   Без vue-query. */

import {
  type Component,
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

import { watchDirectRead } from '../errors/direct-reads.ts'
import { describeFailure, type Failure } from '../errors/index.ts'
import { RetryIcon } from '../icons.ts'
import { cacheGeneration } from './cache.ts'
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
  /** Значение в форме, в обе стороны: выбор пишется в него, а появившееся в нём выбирается. `''` и `null` — не выбрано. */
  modelValue?: Ref<V | V[] | null | undefined>
  /** Открытие окна: поиск сброшен, выдача читается заново, пока едет — видна прежняя. Выбранное берётся из `modelValue`, без него
   *  сбрасывается. */
  openRef?: Ref<boolean>
  /** Читать при монтировании. */
  immediate?: boolean
  /** О сбое скажет сама страница: промолчат и список, и общая полоска (`/query/notice`). */
  ownFailure?: boolean
  request?: ReadRequest<SelectOption[]>
}

interface SelectSearch<V extends string | number> {
  /** Сбой выдачи — тоже строки: «Не удалось загрузить список» и «Повторить». */
  items: ComputedRef<SelectMenuItem<V>[]>
  searchTerm: Ref<string>
  /** Выдача едет, а показать нечего. */
  isLoading: ComputedRef<boolean>
  isSearching: ComputedRef<boolean>
  /** Пришло ровно столько, сколько просили: остальное найдёт только поиск. Скажите об этом под списком — он обрывается молча. */
  hasMore: ComputedRef<boolean>
  /** В `items` ответ выдачи, при повторном открытии — прежний. Отказ его не ставит. */
  isInitialized: Ref<boolean>
  failure: Ref<Failure | undefined>
  /** Ждёт ответа выдачи, а не обещания запроса: кончается и без сети, и при размонтировании. */
  loadInitial: () => Promise<void>
  /** Сбросить выбор и поиск. Прочитанные списки остаются до `clearListCache()`. */
  reset: () => void
  /**
   * Название значения, не выбирая его: `:text="owners.labelOf"` у `EditDispute`. Нескольких — через запятую, пустого — пустая строка. Значение
   * вне выдачи дочитывается по `selectedIds`; пока ответа нет — `undefined`, а потом шаблон перерисуется сам.
   */
  labelOf: (value: V | readonly V[] | null | undefined) => string | undefined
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
interface AnySelectSearch extends Omit<SelectSearch<Value>, 'labelOf'> {
  labelOf(value: Value | readonly Value[] | null | undefined): string | undefined
  selected: Ref<Selected>
  value(): Value | Value[] | undefined
  setSelected(item: Selected): void
  setSelectedByValue(value: Value | Value[] | null | undefined): Promise<void>
}

const isOptions = (body: unknown): body is SelectOption[] => Array.isArray(body)

const ABSENT = 'Нет в списке'

/* Строка списка, которую не выбирают; остальные поля читают `USelectMenu` и `UInputMenu`. */
interface ServiceItem extends SelectMenuItem {
  type?: 'label'
  icon?: Component
  onSelect?: (event: Event) => void
}

/* `''` и `null` в форме — «не выбрано». */
const filled = (id: unknown): id is Value => id !== undefined && id !== null && id !== ''
const idsOf = (value: unknown): string => JSON.stringify([value].flat().filter(filled).map(String))

export function useSelectSearch<V extends Value = Value>(
  options: SelectSearchOptions<V> & { multiple: true },
): MultipleSelectSearch<V>
export function useSelectSearch<V extends Value = Value>(
  options: SelectSearchOptions<V> & { multiple?: false },
): SingleSelectSearch<V>
export function useSelectSearch(options: SelectSearchOptions<Value>): AnySelectSearch {
  const {
    endpoint,
    queryParams,
    initialLimit = 100,
    searchDebounce = 300,
    multiple = false,
    modelValue,
    openRef,
  } = options
  const transport = options.request ?? fetchRead<SelectOption[]>(isOptions)
  const none = (): Selected => (multiple ? [] : undefined)

  const searchTerm = ref('')
  const search = ref('')
  const found = shallowRef<SelectMenuItem[]>([])
  const selected = ref<Selected>(none())
  const started = ref(false)
  const loading = ref(false)
  const isInitialized = ref(false)
  const failure = shallowRef<Failure>()

  /* Выдача по параметрам: стёртый поиск и повторное открытие показывают прежний список сразу, а перечитывают следом. */
  const seen = new Map<string, SelectMenuItem[]>()
  /* Ответы по `selectedIds`: тот же набор, спрошенный снова (модель и `setSelectedByValue`, повторное открытие), — без запроса. */
  const asked = new Map<string, Promise<SelectOption[]>>()
  /* Названия, дочитанные для `labelOf`. */
  const labels = shallowRef<ReadonlyMap<string, string>>(new Map())
  let generation = cacheGeneration()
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

  function readSelected(ids: Value[]): Promise<SelectOption[]> {
    const params = { ...toValue(queryParams), selectedIds: ids.join(',') }
    const key = JSON.stringify(params)
    let answer = asked.get(key)
    if (answer === undefined) {
      answer = read(params, new AbortController())
      asked.set(key, answer)
      /* Неудачу не запоминаем. */
      void answer.catch(() => asked.delete(key))
    }
    return answer
  }

  function show(items: SelectMenuItem[]): void {
    found.value = items
    isInitialized.value = true
  }

  function forgetLists(): void {
    seen.clear()
    asked.clear()
    labels.value = new Map()
    found.value = []
    isInitialized.value = false
  }

  /* `clearListCache()` — выход или смена аккаунта: прочитанное прежним человеком не показывается. */
  function forgetStale(): void {
    if (generation === cacheGeneration()) return
    generation = cacheGeneration()
    forgetLists()
  }

  async function load(): Promise<void> {
    flight?.abort()
    const controller = new AbortController()
    flight = controller
    forgetStale()
    const params = query()
    const key = JSON.stringify(params)
    requested = key
    const known = seen.get(key)
    if (known) show(known)
    loading.value = true
    try {
      const items = await read(params, controller)
      if (flight !== controller) return
      seen.set(key, items)
      show(items)
      failure.value = undefined
    } catch (error) {
      /* Отменённый поиск список не трогает: выдачу принесёт следующий. */
      if (flight !== controller) return
      const refusal = describeFailure(error)
      failure.value = refusal
      /* Права забрали: прежний список больше не показывается. */
      if (refusal.kind === 'unauthorized' || refusal.kind === 'forbidden') forgetLists()
    }
    loading.value = false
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

  /* Поиск и выдача — как до первого `loadInitial()`, но прежний список по этим параметрам уже на экране. */
  function restart(): void {
    choice += 1
    abort()
    searchTerm.value = ''
    search.value = ''
    started.value = false
    failure.value = undefined
    forgetStale()
    const known = seen.get(JSON.stringify(query()))
    found.value = known ?? []
    isInitialized.value = known !== undefined
  }

  function reset(): void {
    restart()
    selected.value = none()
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
  watchDirectRead({
    error: () => {
      const isShown = options.immediate || openRef?.value !== false
      return isShown && !options.ownFailure ? failure.value?.cause : undefined
    },
    hasData: () => isInitialized.value,
    retry: load,
  })
  let disposed = false
  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true
      clearTimeout(pause)
      abort()
    })
  }

  const chosen = (): SelectMenuItem[] => {
    const value = selected.value
    if (Array.isArray(value)) return value
    return value ? [value] : []
  }
  /* СБОЙ — В САМОМ СПИСКЕ: пустой он назвал бы себя «Нет данных», а общую полоску окно формы закрывает затемнением. Значения у строк свои:
     пустое нашёл бы поиск варианта по незаполненному полю. */
  const service: ServiceItem[] = [
    { type: 'label', value: 'nuxt-stack:failure', label: 'Не удалось загрузить список' },
    {
      value: 'nuxt-stack:retry',
      label: 'Повторить',
      icon: RetryIcon,
      onSelect(event) {
        /* Отменённый выбор не закрывает список и не трогает поле. */
        event.preventDefault()
        void load()
      },
    },
  ]
  const items = computed(() => {
    const isUnnamed = failure.value !== undefined && !options.ownFailure
    /* На набранное ответа нет: прежняя выдача — не про него. */
    if (searchTerm.value !== '') return isUnnamed ? service : found.value
    const listed = new Set(found.value.map((item) => item.value))
    return [
      ...chosen().filter((item) => !listed.has(item.value)),
      ...found.value,
      ...(isUnnamed && !isInitialized.value ? service : []),
    ]
  })

  /* Выбор чистится без записи в модель. */
  let silent = false
  if (modelValue) {
    watch(
      selected,
      () => {
        if (silent) return
        const next = multiple ? chosen().map((item) => item.value) : chosen()[0]?.value
        if (JSON.stringify([next].flat()) === JSON.stringify([modelValue.value].flat())) return
        modelValue.value = next
      },
      { deep: true, flush: 'sync' },
    )
  }

  async function setSelectedByValue(value: Value | Value[] | null | undefined): Promise<void> {
    const mine = ++choice
    const before = selected.value
    const wanted = [value].flat().filter(filled)
    if (wanted.length === 0) {
      selected.value = none()
      return
    }
    forgetStale()
    const listed = new Map([...seen.values(), found.value].flat().map((item) => [String(item.value), item]))
    const missing = wanted.filter((id) => !listed.has(String(id)))
    /* Вариант не в первой выдаче (старая запись, дальше лимита) всё равно выбран: иначе форма молча потеряла бы значение. */
    let placeholder = ABSENT
    if (missing.length > 0) {
      try {
        for (const item of await readSelected(missing)) listed.set(String(item.value), item)
      } catch {
        placeholder = 'Не загружено'
      }
      /* Пока ответ ехал, окно переоткрыли или человек выбрал другое. */
      if (mine !== choice || selected.value !== before) return
    }
    const picked = wanted.map((id) => listed.get(String(id)) ?? { value: id, label: placeholder })
    selected.value = multiple ? picked : picked[0]
  }

  async function readLabels(ids: Value[]): Promise<void> {
    const born = generation
    /* Без ответа слов нет, а `readSelected` спросит снова, когда понадобится. */
    const answer = await readSelected(ids).catch(() => undefined)
    if (answer === undefined || born !== cacheGeneration()) return
    const named = new Map(answer.map((item) => [String(item.value), item.label]))
    labels.value = new Map([
      ...labels.value,
      ...ids.map((id) => [String(id), named.get(String(id)) ?? ABSENT] as const),
    ])
  }

  /* Зовут из шаблона: здесь ничего реактивного не пишем, поэтому списки прежнего человека не чистим, а не смотрим. */
  function labelOf(value: Value | readonly Value[] | null | undefined): string | undefined {
    const ids = [value].flat().filter(filled)
    if (ids.length === 0) return ''
    if (generation !== cacheGeneration()) return undefined
    const known = new Map(labels.value)
    for (const item of [...seen.values(), found.value, chosen()].flat()) known.set(String(item.value), item.label)
    const missing = ids.filter((id) => !known.has(String(id)))
    if (missing.length === 0) return ids.map((id) => known.get(String(id))).join(', ')
    void readLabels(missing)
    return undefined
  }

  /* Выбранное следует за моделью; совпало — не трогаем и не спрашиваем. */
  function follow(): void {
    if (modelValue && idsOf(modelValue.value) !== idsOf(chosen().map((item) => item.value))) {
      void setSelectedByValue(modelValue.value)
    }
  }
  async function start(): Promise<void> {
    const mine = choice
    await loadInitial()
    /* Пока ехала выдача, выбрали вызовом — это новее. */
    if (!disposed && mine === choice) follow()
  }

  if (modelValue) {
    watch(
      () => idsOf(modelValue.value),
      () => {
        /* Подпись прежнего значения, что ещё в пути, уже не нужна. */
        choice += 1
        /* Окно закрыто: подпись спросит открытие. */
        if (options.immediate || openRef?.value !== false) follow()
      },
      { flush: 'sync' },
    )
  }
  if (openRef) {
    watch(openRef, (open) => {
      if (!open) return
      restart()
      /* Значение в форме — её: выбранное берётся из него заново, а не стирает его. */
      silent = true
      selected.value = none()
      silent = false
      void start()
    })
  }
  if (options.immediate) {
    if (getCurrentInstance()) onMounted(start)
    else void start()
  } else if (!import.meta.server && openRef?.value !== false) follow()

  return {
    items,
    searchTerm,
    selected,
    isLoading: computed(() => loading.value && !isInitialized.value),
    isSearching: computed(() => loading.value && isInitialized.value),
    hasMore: computed(() => found.value.length === initialLimit),
    isInitialized,
    failure,
    value: () => (multiple ? chosen().map((item) => item.value) : chosen()[0]?.value),
    setSelected: (item: Selected) => {
      if (multiple) selected.value = Array.isArray(item) ? item : item ? [item] : []
      else selected.value = Array.isArray(item) ? item[0] : item
    },
    setSelectedByValue,
    labelOf,
    loadInitial,
    reset,
  }
}
