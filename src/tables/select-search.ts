/* SEARCH IN A FORM SELECT via a `defineSelectHandler` endpoint: results with a typing pause and the labels of
   the selected. The selection itself is the form value: there is no second copy of it, so a late response
   with labels does not change the selection. No vue-query. */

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
  toRaw,
  toValue,
  watch,
} from 'vue'

import { watchDirectRead } from '../errors/direct-reads.ts'
import { isFields } from '../errors/fields.ts'
import { describeFailure, type Failure } from '../errors/index.ts'
import { hasKeys } from '../has-keys.ts'
import { LIST_STATUS } from '../list-status.ts'
import { say } from '../words/tables/index.ts'
import { cacheGeneration } from './cache.ts'
import type { SelectOption } from './filters.ts'
import { RetryIcon } from './icons.ts'
import { fetchRead, type ReadRequest, withDeadline } from './read.ts'

export interface SelectMenuItem<V extends string | number = string | number> {
  label: string
  value: V
  /* Read by `USelectMenu` and `UInputMenu`. Only the status rows and «Повторить» have them; `onSelect` is also on the options while the answer to
     the typed text is on its way, to cancel Enter. */
  type?: 'label'
  class?: string
  icon?: Component
  onSelect?: (event: Event) => void
}

export interface SelectSearchOptions<V extends string | number> {
  endpoint: string
  /** Reactive: when they change, the results are re-read (dependent selects). */
  queryParams?: MaybeRefOrGetter<Record<string, unknown>>
  initialLimit?: number
  /** Typing pause before the request, ms; clearing the input has no pause. */
  searchDebounce?: number
  multiple?: boolean
  /** The form value, two-way: a selection is written to it, and what appears in it gets selected.
   *  `''` and `null` mean nothing is selected. */
  modelValue?: Ref<V | V[] | null | undefined>
  /** Window opening: the search is reset, the results are read again, and while that is in flight
   *  the previous ones are shown. The selection is taken from `modelValue`; without `modelValue`, the selection
   *  is reset. */
  openRef?: Ref<boolean>
  /** Read on mount. */
  immediate?: boolean
  /** The page reports the failure itself: both the list and the shared strip (`/query/notice`) stay silent. */
  ownFailure?: boolean
  request?: ReadRequest<SelectOption[]>
}

interface SelectSearch<V extends string | number> {
  /** Rows for `USelectMenu`: the options, and while there are none, «Загрузка…» or «Не удалось загрузить список» and «Повторить». */
  items: ComputedRef<SelectMenuItem<V>[]>
  /** Options only: for code that searches among them or takes the first one. */
  options: ComputedRef<SelectMenuItem<V>[]>
  /** `options` answer what has been typed. `false`: still the previous ones, and Enter would pick
   *  a wrong one from them; `items` accounts for this. */
  isCurrent: ComputedRef<boolean>
  searchTerm: Ref<string>
  /** The response is in flight and there is nothing to show. */
  isLoading: ComputedRef<boolean>
  isSearching: ComputedRef<boolean>
  /** Exactly as many arrived as were requested: only a search will find the rest. Say so under the list: it cuts off silently. */
  hasMore: ComputedRef<boolean>
  /** `items` holds the response with the results; on reopening, the previous one. A failure does not set this flag. */
  isInitialized: Ref<boolean>
  failure: Ref<Failure | undefined>
  /** Waits for the response with the results, not for the request's promise: it also ends without network and on unmount. */
  loadInitial: () => Promise<void>
  /** Ask again for what failed to load: the results with the same search and the names of the selected values. */
  retry: () => Promise<void>
  /** Reset the selection and the search. The lists already read are kept until `clearListCache()`. */
  reset: () => void
  /**
   * The name of a value without selecting it: `:text="owners.labelOf"` in `EditDispute`. Several values give
   * a comma-separated list, an empty one gives an empty string. A value outside the results is fetched
   * via `selectedIds`; until there is a response it is `undefined`, and then the template re-renders by itself.
   */
  labelOf: (value: V | readonly V[] | null | undefined) => string | undefined
}

export interface SingleSelectSearch<V extends string | number> extends SelectSearch<V> {
  /** Set immediately; while the name is in flight, it is «Загрузка…». */
  selected: Ref<SelectMenuItem<V> | undefined>
  value: () => V | undefined
  setSelected: (item: SelectMenuItem<V> | undefined) => void
  /** Values outside the results are fetched additionally by `selectedIds`. */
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

/* Wider than both overloads. Methods, not function properties: TS checks their parameters bivariantly, so the
   overloads are compatible with the implementation without casts. */
interface AnySelectSearch extends Omit<SelectSearch<Value>, 'labelOf'> {
  labelOf(value: Value | readonly Value[] | null | undefined): string | undefined
  selected: Ref<Selected>
  value(): Value | Value[] | undefined
  setSelected(item: Selected): void
  setSelectedByValue(value: Value | Value[] | null | undefined): Promise<void>
}

/** Clicked with a mouse or a finger: Enter in a Nuxt UI list is also a click, but a programmatic one. */
export function isByHand(event: Event): boolean {
  const detail: unknown = Reflect.get(event, 'detail')
  return isFields(detail) && detail.originalEvent instanceof Event && detail.originalEvent.isTrusted
}

const isOptions = (body: unknown): body is SelectOption[] => Array.isArray(body)

/* Rows nobody can pick. Headings, not disabled options: Nuxt UI highlights the first option only when the list had none before it, and without the
   highlight Enter picks nothing or a neighbour. Their `value` is never empty: the menu would find it as the option of a blank field. */
const statusRow = (value: string, label: () => string): SelectMenuItem => ({
  type: 'label',
  value: `nuxt-stack:${value}`,
  get label() {
    return label()
  },
  class: LIST_STATUS,
})
const loadingRow = statusRow('loading', () => say.loading)
const unreadRow = statusRow('failure', () => say.listFailed)
const forbiddenRow = statusRow('failure', () => say.listForbidden)

/* A second click on «Повторить» and a second Enter arrive when the response is already in: another option would be in the row's place. */
const HOLD_MS = 500
/* The template would otherwise request a name that failed to load on every render. */
const MUTE_MS = 30_000

/* `''` and `null` in a form mean "nothing selected". */
const filled = (id: unknown): id is Value => id !== undefined && id !== null && id !== ''

/* The row will disappear along with the focus, and the arrow keys would stop responding: focus returns to the search field. */
function focusInput({ target }: Event): void {
  if (!hasKeys()) return
  const list = globalThis.Element !== undefined && target instanceof Element && target.closest('[role="listbox"]')
  if (list) document.querySelector<HTMLElement>(`input[aria-controls="${CSS.escape(list.id)}"]`)?.focus()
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

  /* The results on screen and the parameters they answer. */
  const found = shallowRef<SelectMenuItem[]>([])
  const answered = ref<string>()
  let shownFor = ''
  /* Results by parameters: a cleared search and a reopening show the previous list immediately, then re-read it. */
  const seen = new Map<string, SelectMenuItem[]>()

  /* NAMES, keyed by the value as a string: from all results, from responses to `selectedIds` and from the user. */
  const known = shallowRef<ReadonlyMap<string, SelectMenuItem>>(new Map())
  /* What the endpoint did not return, and under which `queryParams`. */
  const absent = shallowRef<ReadonlyMap<string, string>>(new Map())
  const unread = shallowRef<ReadonlyMap<string, Failure & { at: number }>>(new Map())
  const pending = new Map<string, Promise<void>>()
  /* Captions in place of names: the selection comes back with them from the form field. */
  const blanks = new WeakSet<object>()

  let generation = cacheGeneration()
  /* Parameters of the last send: `reset()` and `loadInitial()` in a row must not read twice. */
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
  const isMuted = (id: Value): boolean => {
    const refusal = unread.value.get(String(id))
    if (refusal === undefined || Date.now() - refusal.at > MUTE_MS) return false
    return !refusal.offline || !navigator.onLine
  }

  const isOnScreen = (): boolean => immediate || openRef?.value !== false
  function itemOf(id: Value): SelectMenuItem {
    const item = isStale() ? undefined : known.value.get(String(id))
    if (item !== undefined) return item
    /* The list is closed, and its button shows the value all the same: a form was filled. In a closed window nobody reads it. */
    if (!isOnScreen() && !isStale() && !isNamed(id) && !isMuted(id)) void ask([id])
    const blank = {
      value: id,
      label: isAbsent(id) ? say.absent : unread.value.has(String(id)) ? say.unread : say.loading,
    }
    blanks.add(blank)
    return blank
  }
  const chosen = computed(() => picked.value.map(itemOf))

  function learn(items: readonly SelectMenuItem[]): void {
    if (items.length === 0) return
    known.value = new Map([...known.value, ...items.map((item) => [String(item.value), item] as const)])
    /* A URL value arrives as a string, but in the results it may be a number: the field matches options by strict equality. */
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

  /** Names of values outside the results, in one request; for one already asked about, we wait for that request. */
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

  /* The results provide the captions for the selection, and a separate request covers what is not in them. */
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

  /* `clearListCache()` means logout or account switch: what the previous user read is not shown. */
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
    /* The previous list stays only while the response to the typed text is in flight.
       Without a search, or under a different parent, it would pass itself off as the whole list. */
    else if (search.value === '' || shownFor !== place) hide()
    loading.value = true
    try {
      const answer = await read(query(), controller)
      if (flight !== controller) return
      seen.set(asked, answer)
      show(answer, asked, place)
      learn(answer)
      failure.value = undefined
      /* The server is back: whatever is missing from this result set too, we will ask for again. */
      forgive()
    } catch (error) {
      /* A cancelled search does not touch the list: the next one will bring the results. */
      if (flight !== controller) return
      const refusal = describeFailure(error)
      failure.value = refusal
      /* Permissions were revoked: the previous list is no longer shown. The names of the chosen values stay:
         they are already in the record the person sees. */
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

  /* Search and results are as before the first `loadInitial()`, but the previous list for these parameters is already on screen. */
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

  /* The chosen items go first, even when not in the results: otherwise the form would silently lose
     the value. During a search, only what was found. */
  function withChosen(list: SelectMenuItem[]): SelectMenuItem[] {
    if (searchTerm.value !== '') return list
    const listed = new Set(list.map(({ value }) => String(value)))
    return [...chosen.value.filter(({ value }) => !listed.has(String(value))), ...list]
  }
  const isAnswered = computed(() => answered.value === key.value)
  /* After a failure the previous results are not about what was asked. */
  const options = computed(() => withChosen(failure.value && !isAnswered.value ? [] : found.value))
  const isLoading = computed(() => loading.value && (answered.value === undefined || failure.value !== undefined))

  /* WAITING AND FAILURE ARE IN THE LIST ITSELF: an empty one would call itself «Нет данных»,
     and the form's modal covers the common strip with its dimming. */
  const isHeld = ref(false)
  const retryRow: SelectMenuItem = {
    value: 'nuxt-stack:retry',
    get label() {
      return say.again
    },
    icon: RetryIcon,
    onSelect(event) {
      /* A cancelled selection does not close the list and does not touch the field. */
      event.preventDefault()
      focusInput(event)
      isHeld.value = true
      hold = setTimeout(() => {
        isHeld.value = false
      }, HOLD_MS)
      void retry()
    },
  }
  /* There is no answer for the typed text yet, the previous results are on screen. Enter would blindly
     take the row highlighted in them, while with a click the person takes the one they see. */
  const notYet = (item: SelectMenuItem): SelectMenuItem => ({
    ...item,
    onSelect(event) {
      if (isByHand(event)) return
      event.preventDefault()
      focusInput(event)
    },
  })
  /* While the retry is in flight, «Загрузка…» replaces the button, and the words above it stay the same:
     the window does not shrink, and a second click does not land outside it. */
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
    /* `null` is sent by the `clear` cross of `USelectMenu`. */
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

  /* Called from the template: we write nothing reactive here, so we do not clear
     the previous person's lists, we just don't look at them. */
  function labelOf(value: Value | readonly Value[] | null | undefined): string | undefined {
    const ids = [value].flat().filter(filled)
    if (ids.every(isNamed)) return ids.map((id) => itemOf(id).label).join(', ')
    if (!isStale()) void ask(ids.filter((id) => !isNamed(id) && !isMuted(id)))
    return undefined
  }

  /* The first results will label the chosen values themselves: while they are in flight, we do not ask. */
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
