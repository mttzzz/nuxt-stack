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
  const { route, router, filters, defaultSort, sortKeys, tabKey } = options
  const page = pageOf(route)
  const reserved = tabKey === undefined ? RESERVED : [...RESERVED, tabKey]

  const isSortKey = (by: string) => sortKeys === undefined || sortKeys.includes(by)
  function readSort(query: AddressQuery): ListSort {
    const by = firstValue(query.sortBy)
    const order = firstValue(query.sortOrder)
    return {
      by: by !== undefined && isSortKey(by) ? by : defaultSort.by,
      order: order === 'asc' || order === 'desc' ? order : defaultSort.order,
    }
  }
  const readTab = (query: AddressQuery) => (tabKey === undefined ? null : (firstValue(query[tabKey]) ?? null))

  const sort = shallowRef(readSort(route.query))
  const search = ref(firstValue(route.query.search) ?? '')
  const tab = ref(readTab(route.query))

  const query = computed(() => ({
    sortBy: sort.value.by,
    sortOrder: sort.value.order,
    ...(search.value !== '' && { search: search.value }),
    ...(tabKey !== undefined && tab.value !== null && { [tabKey]: tab.value }),
    ...filters?.apiFilters.value,
  }))

  function write(): void {
    /* Страницу покидают: писать пришлось бы уже в чужой адрес. */
    if (pageOf(route) !== page) return
    const foreign = foreignQuery(route.query, filters?.definitions ?? [], reserved)
    const next = { ...foreign, ...query.value, ...filters?.addressFilters.value }
    if (!sameQuery(next, route.query)) void router.replace({ query: next, hash: route.hash })
  }

  watch(query, write)
  watch(
    () => route.query,
    (changed) => {
      if (pageOf(route) !== page) return
      /* Новый объект и при тех же значениях: `query` пересчитается, и `write` вернёт в адрес то, чего ссылка не принесла. */
      sort.value = readSort(changed)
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
