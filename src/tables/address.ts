/* ВЫБОРКА В АДРЕСЕ: сортировка, поиск, вкладка и фильтры ⇄ параметры маршрута. Роутер и маршрут передаёт проект. Пишется
   через `replace`: «Назад» уводит со страницы, а не листает фильтры. */

import {
  computed,
  type ComputedRef,
  getCurrentInstance,
  nextTick,
  onMounted,
  type Ref,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { type AddressQuery, firstValue, foreignQuery, pageOf, type RouteLike } from './filters.ts'
import type { Filters } from './use-filters.ts'

/** Что нужно от роутера: `useRouter()` Nuxt подходит как есть. */
export interface RouterLike {
  replace(to: { query: AddressQuery; hash?: string }): unknown
}

export interface ListSort {
  by: string
  order: 'asc' | 'desc'
}

export interface ListAddressOptions {
  /** Маршрут страницы (`useRoute()` Nuxt, а не `vue-router`: тот на уходе уже показывает чужую). */
  route: RouteLike
  router: RouterLike
  filters?: Filters
  defaultSort: ListSort
  /** Разрешённые `sortBy`: чужое из адреса заменяется умолчанием. */
  sortKeys?: readonly string[]
  /** Параметр быстрого переключателя вне фильтров. */
  tabKey?: string
  /** The tab while the address names none, so the first read already asks for it. In the address, an empty value (`?kind=`) is «all». */
  tabInitial?: string
}

export interface ListAddress {
  sortBy: ComputedRef<string>
  sortOrder: ComputedRef<'asc' | 'desc'>
  search: Ref<string>
  tab: Ref<string | null>
  setSort: (by: string, order: 'asc' | 'desc') => void
  /** Щелчок по заголовку: по возрастанию → по убыванию → как список открывается. */
  toggleSort: (by: string) => void
  /** Параметры запроса списка, без `cursor` и `limit`. */
  query: ComputedRef<Record<string, string>>
}

/* `cursor` и `limit` — из запроса строк, в адресе им не место. */
const RESERVED = ['cursor', 'limit', 'sortBy', 'sortOrder', 'search']

function sameQuery(left: AddressQuery, right: AddressQuery): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every((key) => JSON.stringify(left[key]) === JSON.stringify(right[key]))
}

export function useListAddress(options: ListAddressOptions): ListAddress {
  const { route, router, filters, defaultSort, sortKeys, tabKey, tabInitial = '' } = options
  const page = pageOf(route)
  const reserved = tabKey === undefined ? RESERVED : [...RESERVED, tabKey]

  const isSortKey = (by: string) => sortKeys === undefined || sortKeys.includes(by)
  /* Another list on this page has been seen writing its sort. */
  let hasNeighbour = false
  function readSort(query: AddressQuery, current: ListSort): ListSort {
    const by = firstValue(query.sortBy)
    /* A foreign key is the sort of a second list on this page: one's own does not change. */
    if (by !== undefined && !isSortKey(by)) {
      hasNeighbour = true
      return { ...current }
    }
    const order = firstValue(query.sortOrder)
    return { by: by ?? defaultSort.by, order: order === 'asc' || order === 'desc' ? order : defaultSort.order }
  }
  const readTab = (query: AddressQuery) =>
    tabKey === undefined ? null : (firstValue(query[tabKey]) ?? tabInitial) || null

  const sort = shallowRef(readSort(route.query, defaultSort))
  const search = ref(firstValue(route.query.search) ?? '')
  const tab = ref(readTab(route.query))

  const query = computed(() => ({
    sortBy: sort.value.by,
    sortOrder: sort.value.order,
    ...(search.value !== '' && { search: search.value }),
    /* Пустая строка — «все», как и `null`: так её называет переключатель на странице. */
    ...(tabKey !== undefined && tab.value ? { [tabKey]: tab.value } : {}),
    ...filters?.apiFilters.value,
  }))

  /* Only a choice is written: an address without a sort means the default one. */
  function sortInAddress(): AddressQuery {
    const { by, order } = sort.value
    const isDefault = by === defaultSort.by && order === defaultSort.order
    const held = firstValue(route.query.sortBy)
    /* A second list's sort stays where it is. */
    if (isDefault && held !== undefined && !isSortKey(held)) return { sortBy: held, sortOrder: route.query.sortOrder }
    /* With a second list the default is written out instead of leaving: without a sort the other would take its own default. */
    if (isDefault && (held === undefined || !hasNeighbour)) return { sortBy: undefined, sortOrder: undefined }
    return { sortBy: by, sortOrder: order }
  }

  /* The address names the tab only while it is not the initial one. */
  function tabInAddress(): AddressQuery {
    if (tabKey === undefined) return {}
    const chosen = tab.value ?? ''
    return { [tabKey]: chosen === tabInitial ? undefined : chosen }
  }

  /* Выборку только что принёс сам адрес. */
  let fromAddress = false

  function write(): void {
    /* Страницу покидают: писать пришлось бы уже в чужой адрес. */
    if (pageOf(route) !== page) return
    const own = { ...query.value, ...filters?.addressFilters.value, ...sortInAddress(), ...tabInAddress() }
    /* Тогда дописывается только то, чего в нём нет. Переписать названное — значит ответить второму списку на той же странице, а он
       ответит нам, и так без конца. */
    const next = fromAddress
      ? { ...own, ...route.query }
      : { ...foreignQuery(route.query, filters?.definitions ?? [], reserved), ...own }
    fromAddress = false
    if (!sameQuery(next, route.query)) void router.replace({ query: next, hash: route.hash })
  }

  watch(query, write)
  watch(
    () => route.query,
    (changed) => {
      if (pageOf(route) !== page) return
      fromAddress = true
      /* A new object even with the same values: `query` is recomputed and `write` puts back into the address what the link did not bring. */
      sort.value = readSort(changed, sort.value)
      search.value = firstValue(changed.search) ?? ''
      tab.value = readTab(changed)
      filters?.apply(changed)
    },
  )
  /* Первая запись — после монтирования: переход из `setup` сорвал бы идущий. */
  if (getCurrentInstance()) onMounted(write)
  else void nextTick(write)

  function setSort(by: string, order: 'asc' | 'desc'): void {
    if (isSortKey(by)) sort.value = { by, order }
  }

  return {
    sortBy: computed(() => sort.value.by),
    sortOrder: computed(() => sort.value.order),
    search,
    tab,
    setSort,
    toggleSort(by) {
      if (sort.value.by !== by) setSort(by, 'asc')
      else if (sort.value.order === 'asc') setSort(by, 'desc')
      else if (by === defaultSort.by) setSort(by, 'asc')
      else setSort(defaultSort.by, defaultSort.order)
    },
    query,
  }
}
