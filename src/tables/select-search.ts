/* ПОИСК В СЕЛЕКТЕ ФОРМЫ по ручке `defineSelectHandler`: выдача с паузой набора и названия выбранного. Само выбранное — это значение формы:
   второй его копии нет, поэтому поздний ответ о названиях выбор не меняет. Без vue-query. */

import {
  type Component,
  computed,
  type ComputedRef,
  getCurrentInstance,
  getCurrentScope,
  nextTick,
  type MaybeRefOrGetter,
  onMounted,
  onScopeDispose,
  type Ref,
  ref,
  shallowRef,
  toRaw,
  toValue,
  watch,
} from 'vue'

import { watchDirectRead } from '../errors/direct-reads.ts'
import { isFields } from '../errors/fields.ts'
import { describeFailure, type Failure } from '../errors/index.ts'
import { NoAccessIcon, RetryIcon, WaitIcon } from '../icons.ts'
import { cacheGeneration } from './cache.ts'
import type { SelectOption } from './filters.ts'
import { fetchRead, type ReadRequest, withDeadline } from './read.ts'

export interface SelectMenuItem<V extends string | number = string | number> {
  label: string
  value: V
  /* Ниже — у служебных строк («Загрузка…», «Не удалось загрузить список», «Повторить»), а `onSelect` ещё у вариантов, пока едет ответ на
     набранное: Enter он отменяет. Читают их `USelectMenu` и `UInputMenu`. */
  type?: 'label'
  icon?: Component
  ui?: { itemLeadingIcon: string }
  disabled?: boolean
  onSelect?: (event: Event) => void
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
  /** Строки для `USelectMenu`: варианты, а пока их нет — «Загрузка…» или «Не удалось загрузить список» и «Повторить». */
  items: ComputedRef<SelectMenuItem<V>[]>
  /** Только варианты: для кода, который ищет среди них или берёт первый. */
  options: ComputedRef<SelectMenuItem<V>[]>
  /** `options` — ответ на то, что набрано. `false` — ещё прежние, и Enter взял бы из них чужое; в `items` это учтено. */
  isCurrent: ComputedRef<boolean>
  searchTerm: Ref<string>
  /** Ответ едет, а показать нечего. */
  isLoading: ComputedRef<boolean>
  isSearching: ComputedRef<boolean>
  /** Пришло ровно столько, сколько просили: остальное найдёт только поиск. Скажите об этом под списком — он обрывается молча. */
  hasMore: ComputedRef<boolean>
  /** В `items` ответ выдачи, при повторном открытии — прежний. Отказ его не ставит. */
  isInitialized: Ref<boolean>
  failure: Ref<Failure | undefined>
  /** Ждёт ответа выдачи, а не обещания запроса: кончается и без сети, и при размонтировании. */
  loadInitial: () => Promise<void>
  /** Спросить снова то, что не прочиталось: выдачу с тем же поиском и названия выбранного. */
  retry: () => Promise<void>
  /** Сбросить выбор и поиск. Прочитанные списки остаются до `clearListCache()`. */
  reset: () => void
  /**
   * Название значения, не выбирая его: `:text="owners.labelOf"` у `EditDispute`. Нескольких — через запятую, пустого — пустая строка. Значение
   * вне выдачи дочитывается по `selectedIds`; пока ответа нет — `undefined`, а потом шаблон перерисуется сам.
   */
  labelOf: (value: V | readonly V[] | null | undefined) => string | undefined
}

export interface SingleSelectSearch<V extends string | number> extends SelectSearch<V> {
  /** Стоит сразу; пока название едет — «Загрузка…». */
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

/** Щёлкнули мышью или пальцем: Enter в списке Nuxt UI — тоже щелчок, но программный. */
export function isByHand(event: Event): boolean {
  const detail: unknown = Reflect.get(event, 'detail')
  return isFields(detail) && detail.originalEvent instanceof Event && detail.originalEvent.isTrusted
}

const isOptions = (body: unknown): body is SelectOption[] => Array.isArray(body)

const LOADING = 'Загрузка…'
const UNREAD = 'Не загружено'
const ABSENT = 'Нет в списке'
/* Строки, которые не выбрать: значения у них свои, пустое нашёл бы поиск варианта по незаполненному полю. Хотя бы одна — пункт, пусть и
   недоступный: список из одних заголовков Nuxt UI считает пустым и пишет над ним «Нет данных». */
const loadingRow: SelectMenuItem = {
  value: 'nuxt-stack:loading',
  label: LOADING,
  icon: WaitIcon,
  /* Класс есть в теме самого списка: так крутится его значок загрузки. */
  ui: { itemLeadingIcon: 'animate-spin' },
  disabled: true,
}
const forbiddenRow: SelectMenuItem = {
  value: 'nuxt-stack:failure',
  label: 'Нет доступа к списку',
  icon: NoAccessIcon,
  disabled: true,
}
const unreadRow: SelectMenuItem = {
  type: 'label',
  value: 'nuxt-stack:failure',
  label: 'Не удалось загрузить список',
}

/* Второй щелчок по «Повторить» и второй Enter приходят, когда ответ уже есть: на месте строки стоял бы чужой вариант. */
const HOLD_MS = 500
/* Название, которое не прочиталось, шаблон спрашивал бы на каждой отрисовке. */
const MUTE_MS = 30_000

/* `''` и `null` в форме — «не выбрано». */
const filled = (id: unknown): id is Value => id !== undefined && id !== null && id !== ''

/* Строка исчезнет вместе с фокусом, и стрелки замолчали бы: он возвращается в поле поиска. */
function focusInput({ target }: Event): HTMLElement | null {
  const list = globalThis.Element !== undefined && target instanceof Element && target.closest('[role="listbox"]')
  const input = list ? document.querySelector<HTMLElement>(`input[aria-controls="${CSS.escape(list.id)}"]`) : null
  input?.focus()
  return input
}

/* Пункты Nuxt UI различает по номеру строки: подсветка осталась бы на той, где стояла кнопка, и Enter взял бы второй вариант вместо первого. */
async function highlightFirst(input: HTMLElement | null): Promise<void> {
  await nextTick()
  input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))
}

export function useSelectSearch<V extends Value = Value>(
  options: SelectSearchOptions<V> & { multiple: true },
): MultipleSelectSearch<V>
export function useSelectSearch<V extends Value = Value>(
  options: SelectSearchOptions<V> & { multiple?: false },
): SingleSelectSearch<V>
export function useSelectSearch(settings: SelectSearchOptions<Value>): AnySelectSearch {
  const {
    endpoint,
    queryParams,
    initialLimit = 100,
    searchDebounce = 300,
    multiple = false,
    modelValue,
    openRef,
    immediate = false,
    ownFailure = false,
    request = fetchRead<SelectOption[]>(isOptions),
  } = settings

  const searchTerm = ref('')
  const search = ref('')
  const started = ref(false)
  const loading = ref(false)
  const failure = shallowRef<Failure>()

  const query = (): Record<string, unknown> => ({
    ...toValue(queryParams),
    limit: initialLimit,
    ...(search.value !== '' && { search: search.value }),
  })
  const key = computed(() => JSON.stringify(query()))
  const parent = (): string => JSON.stringify(toValue(queryParams) ?? {})

  /* Выдача на экране и параметры, на которые она отвечает. */
  const found = shallowRef<SelectMenuItem[]>([])
  const answered = ref<string>()
  let shownFor = ''
  /* Выдача по параметрам: стёртый поиск и повторное открытие показывают прежний список сразу, а перечитывают следом. */
  const seen = new Map<string, SelectMenuItem[]>()

  /* НАЗВАНИЯ, по значению строкой: из всех выдач, из ответов по `selectedIds` и от самого человека. */
  const known = shallowRef<ReadonlyMap<string, SelectMenuItem>>(new Map())
  /* Чего ручка не отдала, и при каких `queryParams`. */
  const absent = shallowRef<ReadonlyMap<string, string>>(new Map())
  const unread = shallowRef<ReadonlyMap<string, Failure & { at: number }>>(new Map())
  const pending = new Map<string, Promise<void>>()
  /* Подписи вместо названий: выбранное возвращается с ними из поля формы. */
  const blanks = new WeakSet<object>()

  let generation = cacheGeneration()
  /* Параметры последней отправки: `reset()` и `loadInitial()` подряд не должны читать дважды. */
  let requested = ''
  let flight: AbortController | undefined
  const waiting: (() => void)[] = []
  const settle = () => {
    for (const resolve of waiting.splice(0)) resolve()
  }

  const own = shallowRef<Value[]>([])
  const picked = computed(() => [modelValue ? modelValue.value : own.value].flat().filter(filled))
  function pick(ids: Value[]): void {
    const next = multiple ? ids : ids.slice(0, 1)
    if (JSON.stringify(next) === JSON.stringify(picked.value)) return
    if (modelValue) modelValue.value = multiple ? next : next[0]
    else own.value = next
  }

  const isStale = (): boolean => generation !== cacheGeneration()
  const isAbsent = (id: Value): boolean => absent.value.get(String(id)) === parent()
  const isNamed = (id: Value): boolean => !isStale() && (known.value.has(String(id)) || isAbsent(id))
  function itemOf(id: Value): SelectMenuItem {
    const item = isStale() ? undefined : known.value.get(String(id))
    if (item !== undefined) return item
    const blank = { value: id, label: isAbsent(id) ? ABSENT : unread.value.has(String(id)) ? UNREAD : LOADING }
    blanks.add(blank)
    return blank
  }
  const chosen = computed(() => picked.value.map(itemOf))

  function learn(items: readonly SelectMenuItem[]): void {
    if (items.length === 0) return
    known.value = new Map([...known.value, ...items.map((item) => [String(item.value), item] as const)])
    /* Из адреса значение приходит строкой, а в выдаче бывает числом: поле ищет вариант строгим равенством. */
    pick(picked.value.map((id) => known.value.get(String(id))?.value ?? id))
  }

  const read = (params: Record<string, unknown>, controller: AbortController): Promise<SelectOption[]> =>
    withDeadline(controller, (signal) => request(endpoint, { query: params, signal }))

  async function readNames(ids: readonly Value[], place: string): Promise<void> {
    const born = generation
    try {
      const items = await read({ ...toValue(queryParams), selectedIds: ids.join(',') }, new AbortController())
      if (born !== cacheGeneration()) return
      const given = new Set(items.map(({ value }) => String(value)))
      const lost = ids.map(String).filter((id) => !given.has(id))
      if (lost.length > 0) absent.value = new Map([...absent.value, ...lost.map((id) => [id, place] as const)])
      forgive(ids)
      learn(items)
    } catch (error) {
      if (born !== cacheGeneration()) return
      const refusal = { ...describeFailure(error), at: Date.now() }
      unread.value = new Map([...unread.value, ...ids.map((id) => [String(id), refusal] as const)])
    }
  }

  /** Названия значений вне выдачи, одним запросом; о каком уже спросили, того ждём. */
  async function ask(ids: readonly Value[]): Promise<void> {
    const place = parent()
    const nameKey = (id: Value): string => `${place}|${String(id)}`
    const missing = ids.filter((id) => !pending.has(nameKey(id)))
    if (missing.length > 0) {
      const answer = readNames(missing, place)
      for (const id of missing) pending.set(nameKey(id), answer)
      const forget = (): void => {
        for (const id of missing) if (pending.get(nameKey(id)) === answer) pending.delete(nameKey(id))
      }
      void answer.then(forget)
    }
    await Promise.all(ids.flatMap((id) => pending.get(nameKey(id)) ?? []))
  }

  function forgive(ids: readonly Value[] = [...unread.value.keys()]): void {
    if (unread.value.size === 0) return
    const names = new Set(ids.map(String))
    unread.value = new Map([...unread.value].filter(([id]) => !names.has(id)))
  }

  const isMuted = (id: Value): boolean => {
    const refusal = unread.value.get(String(id))
    if (refusal === undefined || Date.now() - refusal.at > MUTE_MS) return false
    return !refusal.offline || !navigator.onLine
  }

  const isOnScreen = (): boolean => immediate || openRef?.value !== false
  /* Выбранное подписывает выдача, а чего в ней нет — свой запрос. */
  function nameChosen(): Promise<void> {
    forgetStale()
    return ask(picked.value.filter((id) => !isNamed(id) && !isMuted(id)))
  }

  function show(answer: SelectMenuItem[], asked: string, place: string): void {
    found.value = answer
    answered.value = asked
    shownFor = place
  }
  function hide(): void {
    found.value = []
    answered.value = undefined
  }

  function forgetLists(): void {
    seen.clear()
    pending.clear()
    known.value = new Map()
    absent.value = new Map()
    unread.value = new Map()
    hide()
  }

  /* `clearListCache()` — выход или смена аккаунта: прочитанное прежним человеком не показывается. */
  function forgetStale(): void {
    if (!isStale()) return
    generation = cacheGeneration()
    forgetLists()
  }

  async function load(): Promise<void> {
    flight?.abort()
    const controller = new AbortController()
    flight = controller
    forgetStale()
    const asked = key.value
    const place = parent()
    requested = asked
    const before = seen.get(asked)
    if (before) show(before, asked, place)
    /* Прежний список остаётся, только пока едет ответ на набранное. Без поиска и у другого родителя он выдал бы себя за весь. */
    else if (search.value === '' || shownFor !== place) hide()
    loading.value = true
    try {
      const answer = await read(query(), controller)
      if (flight !== controller) return
      seen.set(asked, answer)
      show(answer, asked, place)
      learn(answer)
      failure.value = undefined
      /* Сервер ожил: чего нет и в этой выдаче, спросим снова. */
      forgive()
    } catch (error) {
      /* Отменённый поиск список не трогает: выдачу принесёт следующий. */
      if (flight !== controller) return
      const refusal = describeFailure(error)
      failure.value = refusal
      /* Права забрали: прежний список больше не показывается. Названия выбранного остаются: они и так стоят в записи, которую человек видит. */
      if (refusal.kind === 'unauthorized' || refusal.kind === 'forbidden') {
        seen.clear()
        hide()
      }
    }
    loading.value = false
    settle()
    if (isOnScreen()) void nameChosen()
  }

  function loadInitial(): Promise<void> {
    if (!started.value) {
      started.value = true
      void load()
    }
    if (!loading.value || seen.has(key.value)) return Promise.resolve()
    return new Promise((resolve) => waiting.push(resolve))
  }

  async function retry(): Promise<void> {
    forgive()
    await Promise.all([failure.value && load(), nameChosen()])
  }

  function abort(): void {
    flight?.abort()
    flight = undefined
    loading.value = false
    settle()
  }

  /* Поиск и выдача — как до первого `loadInitial()`, но прежний список по этим параметрам уже на экране. */
  function restart(): void {
    abort()
    searchTerm.value = ''
    search.value = ''
    started.value = false
    failure.value = undefined
    forgetStale()
    forgive()
    const before = seen.get(key.value)
    if (before) show(before, key.value, parent())
    else hide()
  }

  function reset(): void {
    restart()
    pick([])
  }

  let pause: ReturnType<typeof setTimeout> | undefined
  let hold: ReturnType<typeof setTimeout> | undefined
  watch(searchTerm, (text) => {
    clearTimeout(pause)
    if (text === '') search.value = ''
    else {
      pause = setTimeout(() => {
        search.value = text
      }, searchDebounce)
    }
  })
  watch(key, (next) => {
    if (started.value && next !== requested) void load()
  })
  watchDirectRead({
    error() {
      if (!isOnScreen() || ownFailure) return undefined
      return (failure.value ?? [...unread.value.values()][0])?.cause
    },
    hasData: () => answered.value !== undefined,
    retry,
  })
  if (getCurrentScope()) {
    onScopeDispose(() => {
      clearTimeout(pause)
      clearTimeout(hold)
      abort()
    })
  }

  /* Выбранное — первым, даже когда его нет в выдаче: иначе форма молча потеряла бы значение. При поиске — только найденное. */
  function withChosen(list: SelectMenuItem[]): SelectMenuItem[] {
    if (searchTerm.value !== '') return list
    const listed = new Set(list.map(({ value }) => String(value)))
    return [...chosen.value.filter(({ value }) => !listed.has(String(value))), ...list]
  }
  const isAnswered = computed(() => answered.value === key.value)
  /* После отказа прежняя выдача — не про то, что спросили. */
  const options = computed(() => withChosen(failure.value && !isAnswered.value ? [] : found.value))
  const isLoading = computed(() => loading.value && (answered.value === undefined || failure.value !== undefined))

  /* ОЖИДАНИЕ И СБОЙ — В САМОМ СПИСКЕ: пустой он назвал бы себя «Нет данных», а общую полоску окно формы закрывает затемнением. */
  const isHeld = ref(false)
  const retryRow: SelectMenuItem = {
    value: 'nuxt-stack:retry',
    label: 'Повторить',
    icon: RetryIcon,
    onSelect(event) {
      /* Отменённый выбор не закрывает список и не трогает поле. */
      event.preventDefault()
      const input = focusInput(event)
      isHeld.value = true
      const isReleased = new Promise<void>((release) => {
        hold = setTimeout(() => {
          isHeld.value = false
          release()
        }, HOLD_MS)
      })
      void Promise.all([isReleased, retry()]).then(async () => highlightFirst(input))
    },
  }
  /* Ответа на набранное ещё нет, на экране прежняя выдача. Enter взял бы подсвеченную в ней строку вслепую, а щелчком человек берёт ту, что
     видит. */
  const notYet = (item: SelectMenuItem): SelectMenuItem => ({
    ...item,
    onSelect(event) {
      if (isByHand(event)) return
      event.preventDefault()
      focusInput(event)
    },
  })
  /* Пока едет повтор, на месте кнопки — «Загрузка…», а слова над ней прежние: окно не сжимается, и второй щелчок не приходится мимо него. */
  const retrying = (): SelectMenuItem[] => [...withChosen([]), unreadRow, loadingRow]
  const isCurrent = computed(() => searchTerm.value === '' || (isAnswered.value && searchTerm.value === search.value))
  const items = computed(() => {
    if (isHeld.value) return retrying()
    const rows = isCurrent.value ? options.value : options.value.map(notYet)
    if (isAnswered.value) return rows
    if (isLoading.value) return failure.value && !ownFailure ? retrying() : [...rows, loadingRow]
    if (failure.value === undefined || ownFailure) return rows
    const { kind } = failure.value
    const isForbidden = kind === 'forbidden' || kind === 'unauthorized'
    const words = isForbidden ? [forbiddenRow] : [unreadRow, retryRow]
    return [...rows, ...words]
  })

  const selected = computed<Selected>({
    get: () => (multiple ? chosen.value : chosen.value[0]),
    /* `null` шлёт крестик `clear` у `USelectMenu`. */
    set(next: Selected | null) {
      const taken = [next].flat().filter((item) => item !== undefined && item !== null)
      learn(taken.map((item) => toRaw(item)).filter((item) => !blanks.has(item)))
      pick(taken.map(({ value }) => value))
    },
  })

  async function setSelectedByValue(value: Value | Value[] | null | undefined): Promise<void> {
    forgetStale()
    pick([value].flat().filter(filled))
    forgive(picked.value)
    await nameChosen()
  }

  /* Зовут из шаблона: здесь ничего реактивного не пишем, поэтому списки прежнего человека не чистим, а не смотрим. */
  function labelOf(value: Value | readonly Value[] | null | undefined): string | undefined {
    const ids = [value].flat().filter(filled)
    if (ids.every(isNamed)) return ids.map((id) => itemOf(id).label).join(', ')
    if (!isStale()) void ask(ids.filter((id) => !isNamed(id) && !isMuted(id)))
    return undefined
  }

  /* Первая выдача подпишет выбранное сама: пока она едет, не спрашиваем. */
  watch(
    () => JSON.stringify(picked.value),
    () => {
      if (isOnScreen() && !isLoading.value) void nameChosen()
    },
  )
  if (openRef) {
    watch(openRef, (open) => {
      if (!open) return
      restart()
      if (!modelValue) pick([])
      void loadInitial()
    })
  }
  if (immediate) {
    if (getCurrentInstance()) onMounted(loadInitial)
    else void loadInitial()
  } else if (!import.meta.server && isOnScreen()) void nameChosen()

  return {
    items,
    options,
    isCurrent,
    searchTerm,
    selected,
    isLoading,
    isSearching: computed(() => loading.value && !isLoading.value),
    hasMore: computed(() => found.value.length === initialLimit),
    isInitialized: computed(() => answered.value !== undefined),
    failure,
    value: () => (multiple ? picked.value : picked.value[0]),
    setSelected: (item: Selected) => {
      selected.value = multiple || !Array.isArray(item) ? item : item[0]
    },
    setSelectedByValue,
    labelOf,
    loadInitial,
    retry,
    reset,
  }
}
